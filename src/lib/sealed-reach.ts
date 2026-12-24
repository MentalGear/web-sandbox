/**
 * Everything a sealed guest can reach, classified against every row of INHERITED_CONTEXT (S74, class A). In sealed mode
 * guest code reaches the browser through two allowlists only: the worker's globals (worker-globals.ts, with the library's
 * own names and the syntax the language gives) and what the view's renderer admits (its elements, attributes and load
 * kinds, in-sandbox-view.ts; the view runs no guest script). Each name of those lists is classified here against each row:
 *  - `none`: the name cannot make the browser consult the row's inherited state, nor read it, and the cell says why;
 *  - `neutralised`: it could, and a chokepoint of the library stands in front of it (CHOKEPOINTS, each a declaration or a
 *    statement of the code, which the structural test finds);
 *  - `remains`: it does, and what follows is one of the row's documented residuals (INHERITED_CONTEXT, `residuals`), each
 *    with the test that pins it.
 *
 * So class A is closed by enumeration, as the other closed classes were (docs/research/18_finding_classes): a channel of
 * the host page's context that a sealed guest could reach is a cell of this table, not a finding waiting for a review.
 * test/unit/sealed-reach.test.ts fails when a name of either allowlist has no surface, when a row has no column, when a
 * cell names a chokepoint the code does not have, and when a `remains` cell names no residual of its row; so a new
 * allowlisted name, element, attribute or load kind cannot ship unclassified, nor a new row without its column.
 *
 * The table is written by surface: every name has exactly one (what it can do), and each row's column says what each
 * surface is to that row, or, where a single name differs from its surface, what that name is. A cell is looked up by
 * name, then by surface, then by side (`worker` or `view`), and a surface the column does not name is `none` for the
 * column's `rest` reason. A prototype member is classified with its global (the members that differ are listed in
 * REACH_MEMBERS); test/e2e/sealed-reach.spec.ts calls every member of every global the sealed worker keeps, on every
 * engine, on a host page whose policy has a nonce, `'report-sample'` and a keyed report endpoint, and holds that none
 * makes a request, raises a violation or sends a report.
 *
 * Values first: the names come from the lists the code keeps (WORKER_GLOBALS, WORKER_NAVIGATOR_MEMBERS,
 * CODE_FROM_STRING_SINKS, RENDER_ELEMENTS, RENDER_ATTRIBUTES, VIEW_LOAD_KINDS) and the library's own names below.
 * Internal: not exported from the package.
 */
import { CODE_FROM_STRING_SINKS } from './code-from-strings';
import { sealedHostPasses } from './host-passes';
import { RENDER_ATTRIBUTES, RENDER_ELEMENTS, RENDER_NAMED_CONTROLS, VIEW_LOAD_KINDS } from './in-sandbox-view';
import type { InheritedContextId } from './inherited-context';
import { AGENT_MESSAGING, NETWORK_WORKER_GLOBALS, SECURE_CONTEXT_ONLY, WORKER_GLOBALS, WORKER_NAVIGATOR_MEMBERS } from './worker-globals';

/** The relations of a name to a row. */
export const REACH_RELATIONS = ['none', 'neutralised', 'remains'] as const;
export type ReachRelation = (typeof REACH_RELATIONS)[number];

/** A chokepoint of the library: what it does, and the declaration or statement in `file` that is it (`token`, verbatim). */
export interface Chokepoint {
    readonly what: string;
    readonly file: string;
    readonly token: string;
}

/** The library's chokepoints a `neutralised` cell may name. */
export const CHOKEPOINTS = {
    sealedWorkerAllowlist: {
        what: "sealed mode has no network, so its worker has no `fetch`, `XMLHttpRequest` (with `XMLHttpRequestEventTarget` and `XMLHttpRequestUpload`) or `WebSocket`: the names are gone before the bootstrap runs (SEALED_WORKER_GLOBALS, which has none of NETWORK_WORKER_GLOBALS), and no code that could reach the network is in its source",
        file: 'src/lib/worker-globals.ts',
        token: 'export const SEALED_WORKER_GLOBALS',
    },
    sealedFetchRefusal: {
        what: '`sandboxFetch()` refuses in the guest with `FETCH_NOT_ALLOWED` and sends nothing to the host',
        file: 'src/lib/in-sandbox-script.ts',
        token: "'[sandboxFetch] FETCH_NOT_ALLOWED: sealed mode has no network'",
    },
    codeFromStringRefusal: {
        what: "the prelude puts the library's `EvalError` in place of every code-from-string sink (CODE_FROM_STRING_SINKS), which never calls the platform",
        file: 'src/lib/code-from-strings.ts',
        token: 'export function refuseCodeFromStrings(',
    },
    entryImportRefusal: {
        what: "the build refuses an entry that holds an import expression (`import()`, or a phase of one: `import.source()`, `import.defer()`), with the reason `entryImport`, so no worker runs it: sealed mode's worker scans the entry in its prelude and stops before the entry runs (BUILD_FINDINGS), strict mode's host page before any frame exists",
        file: 'src/lib/entry-imports.ts',
        token: 'export function importExpressionAt(',
    },
    strictWorkerAllowlist: {
        what: "strict and sealed mode's worker globals have no `importScripts`",
        file: 'src/lib/worker-globals.ts',
        token: 'export const STRICT_WORKER_GLOBALS',
    },
    webAssemblyRemoval: {
        what: "the worker's allowlist has no `WebAssembly` unless `scriptUnsafe`, which sealed mode refuses",
        file: 'src/lib/worker-globals.ts',
        token: 'export const workerGlobalsFor',
    },
    createObjectUrlRemoval: {
        what: 'the strict prelude deletes `URL.createObjectURL`: the guest mints no URL the view could load',
        file: 'src/lib/in-sandbox-view.ts',
        token: "remove(urlStatics, 'createObjectURL');",
    },
    violationStop: {
        what: "the bootstrap's first capture listener relays a trusted violation and stops it, so no listener of the guest's hears one",
        file: 'src/lib/in-sandbox-script.ts',
        token: 'const stopViolation = (event: Event) =>',
    },
    violationFieldBlanking: {
        what: 'every field of `SecurityPolicyViolationEvent.prototype` reads blank to guest code (VIOLATION_EVENT_FIELDS)',
        file: 'src/lib/in-sandbox-script.ts',
        token: 'const blankViolationFields = () =>',
    },
    originCheck: {
        what: "every frame is sandboxed without `allow-same-origin`, and every bootstrap stays inert unless its origin reads `'null'` (the environment check's `origin` row): the view and its worker have an opaque origin of their own",
        file: 'src/lib/environment-check.ts',
        token: "reason: 'environmentOrigin'",
    },
    baseCheck: {
        what: "every bootstrap stays inert unless its document's base URL is `about:blank` (the environment check's `base` row): a relative URL resolves to nothing",
        file: 'src/lib/environment-check.ts',
        token: "reason: 'environmentBase'",
    },
    isolationRefusal: {
        what: 'the element refuses to build on a host page that has what cross-origin isolation unlocks (it reads `crossOriginIsolated === true`, or it offers a `SharedArrayBuffer` constructor, whatever its flag reads), before any frame exists; each frame\'s bootstrap checks the same of its own realm',
        file: 'src/host.ts',
        token: 'private _buildRefusal(): string | null {',
    },
    oneAgent: {
        what: "the worker's allowlists have no name that starts a second agent or posts to the document that made the worker (`Worker`, `SharedWorker`, `postMessage`), nor `crossOriginIsolated` or `SharedArrayBuffer` (ONE_AGENT_ABSENT): the guest's code runs in one agent, so no memory is shared between two agents of its own, and its global object is the same, on any engine and whatever the headers",
        file: 'src/lib/worker-globals.ts',
        token: 'export const ONE_AGENT_ABSENT = {',
    },
    viewPolicy: {
        what: "sealed mode's view policy, the served file's constant one: `script-src` is the file's guard's and the bootstrap's hashes alone and no source is a network one, so no guest script runs in the view",
        file: 'src/lib/policy-check.ts',
        token: 'export const POLICY_DIRECTIVES = {',
    },
    viewViolationRelay: {
        what: "the view relays a violation's directive, blocked URL and place to the element, never its policy text, and never to the worker",
        file: 'src/lib/in-sandbox-view.ts',
        token: "toHost({ type: 'VIOLATION', directive: name,",
    },
    urlKeepRule: {
        what: "the one rule for a URL in the view (keepsUrl, BD7:ISO-1): a URL attribute, a CSS reference or a registered stylesheet's reference is kept only when it is a URL the view minted, the empty URL, a fragment of the view's document in an SVG reference property, or text that names no URL; everything else goes, whatever its scheme or spelling",
        file: 'src/lib/css-references.ts',
        token: 'export function keepsUrl(',
    },
    rendererUrlDrop: {
        what: 'the renderer keeps a URL attribute only as the URL rule allows (a `blob:` URL the view minted; sealed mode lists no origin), before insertion',
        file: 'src/lib/in-sandbox-view.ts',
        token: 'export function sanitizeRender(',
    },
    cssUrlDrop: {
        what: "every reference of guest CSS the URL rule does not keep (`url()`, `image-set()`, `@import`, `@font-face`, a string) becomes `\"\"` before the view applies it, and every one of a registered stylesheet before the view makes its file (sealed mode: the view's own plan of its files, view-passes.ts)",
        file: 'src/lib/css-references.ts',
        token: 'export function withKeptReferences(',
    },
    styleEncoding: {
        what: "the view's parser is given the guest's markup with no `style` attribute and no `<style>` element in it, in any context (styleMarkup renames them first): Chromium and WebKit check a style attribute as they parse it",
        file: 'src/lib/style-markup.ts',
        token: 'export function styleMarkup(nonce: string): StyleMarkup {',
    },
    cssomDeclaration: {
        what: "a guest style attribute's text becomes the element's CSSOM declaration (the `cssText` setter), which no `style-src` checks, on any engine; no attribute named style is written from guest text",
        file: 'src/lib/in-sandbox-view.ts',
        token: 'call(setCssText, style, [css]);',
    },
    adoptedSheets: {
        what: "a guest `<style>` is an inert `noframes` holding its text, which the view applies as a constructed stylesheet it adopts, in tree order; no `style-src` checks one, on any engine, and no `<style>` element of the guest's is ever in the view",
        file: 'src/lib/in-sandbox-view.ts',
        token: 'const syncSheets = (target: Element, added: readonly Element[]) => {',
    },
    linkRelations: {
        what: 'a kept `<link>` has only the `stylesheet` and `icon` relations: no preload, prefetch or preconnect',
        file: 'src/lib/in-sandbox-view.ts',
        token: "const LINK_RELATIONS = ['stylesheet', 'icon'] as const;",
    },
    svgLocalReferences: {
        what: "SVG paint, clip and mask references name only a fragment of the view's own document",
        file: 'src/lib/in-sandbox-view.ts',
        token: "svgLocalReferences: ['fill', 'stroke', 'clip-path', 'mask'],",
    },
    inertHref: {
        what: "every hyperlink's href becomes `about:blank#` before insertion: no URL of the guest's to navigate to, copy or open",
        file: 'src/lib/in-sandbox-view.ts',
        token: "export const INERT_HREF = 'about:blank#';",
    },
    navigationCancel: {
        what: 'the view cancels every click and auxclick on a link and every submit: no navigation from rendered markup',
        file: 'src/lib/in-sandbox-view.ts',
        token: "addEventListener('click', cancelLink, true);",
    },
    listedLinkMark: {
        what: "the renderer marks an HTML `a` whose href, as written, is one of the embedder's `links` character for character, and the view sends the host page that link's index, an integer, on the user's trusted click on it, and nothing else: no URL of the guest's crosses (design 02, I6)",
        file: 'src/lib/in-sandbox-view.ts',
        token: 'const markListed = (element: Element) => {',
    },
    listedLinkOpen: {
        what: "the host page opens a URL of its own `links` for an integer index within them, with no opener and no referrer: in the task of the view's request where the page reads the click's activation or cannot read it, else at its first reading of it as active or after LINK_ACTIVATION_WAIT_MS, whichever is first (openWhenActivated, links.ts); a new tab of the browser's, on the user's click, which nothing of the guest's is part of",
        file: 'src/host.ts',
        token: "window.open(url, '_blank', LINK_WINDOW_FEATURES);",
    },
    forcedNoReferrer: {
        what: 'the renderer gives every `a`, `area`, `img` and `link` `referrerpolicy="no-referrer"`, whatever the guest wrote',
        file: 'src/lib/in-sandbox-view.ts',
        token: "referrerElements: ['a', 'area', 'img', 'link'],",
    },
    forcedCrossorigin: {
        what: 'the renderer gives every `img`, `video`, `audio` and `link` `crossorigin="anonymous"` before it is connected: no load carries credentials',
        file: 'src/lib/in-sandbox-view.ts',
        token: "['img', 'crossorigin', 'anonymous'],",
    },
    forcedMediaControls: {
        what: 'the renderer gives every `video` `disablepictureinpicture` and every `video` and `audio` `disableremoteplayback`, whatever the guest wrote, before it is connected: the user agent offers no picture-in-picture and no remote playback for the guest\'s media (BD7:ISO-3)',
        file: 'src/lib/in-sandbox-view.ts',
        token: "['video', 'disablepictureinpicture', ''],",
    },
    autoplaySwitch: {
        what: 'the `autoplay` attribute goes unless `allowAutoplay`',
        file: 'src/lib/in-sandbox-view.ts',
        token: "&& !(attribute === 'autoplay' && !switches.autoplay);",
    },
    noDelegation: {
        what: "sealed mode's frame of the served file carries no `allow` attribute: no feature is delegated, so a host Permissions-Policy only narrows what no frame has",
        file: 'src/host.ts',
        token: 'private _prepareSealedFrame(built: FileStore, files: FileSnapshotEntry[]): PreparedBuild {',
    },
    viewEventList: {
        what: 'the view forwards only the event types of VIEW_EVENT_TYPES, none of them a media event',
        file: 'src/lib/in-sandbox-view.ts',
        token: 'export const VIEW_EVENT_TYPES',
    },
    viewFocusRule: {
        what: "`set({ focus })` moves focus only while the view's document has the user's focus: it never takes focus from the host page",
        file: 'src/lib/in-sandbox-view.ts',
        token: "if (!call(hasFocus, document, [])) throw new RangeError('VIEW_FOCUS');",
    },
    viewFocusFunction: {
        what: "the view's one focus (focusWithoutScroll; BD11:EMBEDDER-1, BD13:EMBEDDER-1): every focus of the view goes through it, the platform's `focus()` of the element's namespace with `preventScroll`; `set({ focus })` and a label's activation then reveal the target by assigning scroll offsets inside the view (focusInView); the bootstrap calls no `scrollIntoView` and no other focus, so nothing the view does scrolls an ancestor frame",
        file: 'src/lib/in-sandbox-view.ts',
        token: 'const focusWithoutScroll = (target: Element): boolean => {',
    },
    pressFocus: {
        what: "the focus of the user's press is the view's (focusUnder, BD13:EMBEDDER-1): on a trusted `mousedown`, in capture, before the browser's default action, the view focuses the element the browser would focus (the nearest one up from the target that takes the focus; a select for anything inside it) through its one focus function, so the browser's own focus of the press, and the focus a select, a list box or a search field's clear button gives again, find it focused and scroll nothing, whatever the guest's CSS moves on focus or press; what an engine reveals whatever the view asks is the residual `unpreventableReveal`",
        file: 'src/lib/in-sandbox-view.ts',
        token: "addEventListener('mousedown', focusUnder, true);",
    },
    unpreventableFocusRefusal: {
        what: "the view never focuses itself an input whose focus an engine scrolls through the host page whatever `preventScroll` says (focusScrollsAnyway; VIEW_UNPREVENTABLE_FOCUS_TYPES: `date`, `month`, `week`, `time`, `datetime-local` by the `type` attribute, in any case, on every engine; BD13:EMBEDDER-1): the guest's `set({ focus })` of one is refused (`VIEW_FOCUS_SCROLLS`), and a label's activation clicks one without focusing it",
        file: 'src/lib/in-sandbox-view.ts',
        token: 'const focusScrollsAnyway = (target: Element): boolean => {',
    },
    labelActivation: {
        what: "a label's activation is the view's: the user's trusted click on an HTML `<label>`, off its control, is cancelled in capture, and the view focuses the control through its one focus function and clicks it, which the value model and the forwarder take as the user's",
        file: 'src/lib/in-sandbox-view.ts',
        token: 'const activateLabel = (event: Event) => {',
    },
    forcedNoValidate: {
        what: "the renderer gives every `form` `novalidate`, and keeps no `novalidate` or `formnovalidate` of the guest's: the browser's interactive validation, which focuses an invalid control and scrolls it into view, never runs; the guest still gets its `submit`",
        file: 'src/lib/in-sandbox-view.ts',
        token: "['form', 'novalidate', ''],",
    },
    trustedTypesPolicy: {
        what: "the view parses the guest's markup through the library's own Trusted Types policy, never a string to a sink",
        file: 'src/lib/trusted-types.ts',
        token: "export const TRUSTED_TYPES_POLICY = 'web-sandbox';",
    },
    brokerCapture: {
        what: "host code reads what the guest sends (calls, writes, view frames, errors) through intrinsics captured before any guest data arrives, and measures it as a snapshot",
        file: 'src/lib/rpc.ts',
        token: 'export function createBroker(',
    },
    logRelay: {
        what: "a guest's log line reaches the host page as a normalised `sandbox-log` detail, never as a call of the host page's `console` (the library's own `console.warn` lines are another path and can quote guest text, see Guest text in your console in docs/API.md)",
        file: 'src/lib/sandbox-log.ts',
        token: 'export function toLogDetail(',
    },
    teardownDetach: {
        what: 'the teardown detaches the old environment before it releases anything, so a listener the removal runs re-enters a consistent element',
        file: 'src/lib/environment.ts',
        token: 'export function detachEnvironment(',
    },
    hostPassRule: {
        what: "every pass of the host realm over guest content a sealed build runs is library code over strings and bytes: it hands nothing of the guest's to a platform parser, loader or policy-checked API, and its cost is linear in what it takes (HOST_PASSES; test/unit/host-passes.test.ts scans every pass and the view's frame builders)",
        file: 'src/lib/host-passes.ts',
        token: 'export const HOST_PASSES = {',
    },
    controlNames: {
        what: "the renderer gives every form control a name of the view's (one per distinct guest name, drawn per view; a nameless control one of its own), whatever the guest wrote, and the view maps it back in what it forwards: no store of the browser keyed by a name or an id matches a control of the view",
        file: 'src/lib/in-sandbox-view.ts',
        token: 'export const RENDER_NAMED_CONTROLS',
    },
    forcedAutocompleteOff: {
        what: 'the renderer gives every `form`, `input`, `select` and `textarea` `autocomplete="off"`, and keeps no `autocomplete` of the guest\'s: the browser offers and saves no history of what the user typed in the view',
        file: 'src/lib/in-sandbox-view.ts',
        token: "['input', 'autocomplete', 'off'],",
    },
    valueModel: {
        what: "the view's value model: a control's value reaches the worker only as the user entered it into that control, in a trusted event of that control while the user is in it; anything else is undone at every read the view forwards (describe(), a submit's fields), and the event that announced it is not forwarded, nor a key event that is no KeyboardEvent (notTheUsers), so no event says which fields a fill reached",
        file: 'src/lib/in-sandbox-view.ts',
        token: 'const entered = (element: Element, kind: number): boolean => {',
    },
    viewInsertions: {
        what: "the view admits an insertion into a control only by the user's own act in the view (VIEW_INSERTIONS, VIEW_INSERTION_KINDS): each `inputType` of a `beforeinput`, and the `paste`, `dragenter`, `dragover` and `drop` before one, is cancelled in capture unless its kind is admitted by the user's latest key, composition, primary press or context menu, or a drop by a drag the view's own document started; any button but the primary and the secondary one, pressed, held or released in any order with them, admits nothing (VIEW_BUTTON_EVENTS), so Linux's PRIMARY selection and a drag from outside the view never enter a control",
        file: 'src/lib/in-sandbox-view.ts',
        token: 'export const VIEW_INSERTIONS = {',
    },
    secureContextRemoval: {
        what: "strict and sealed mode's worker has nothing only a secure context has, and reads `isSecureContext` as false, on every engine and page (SECURE_CONTEXT_ONLY): its globals and navigator members are off the strict allowlists, and the prelude deletes its members and pins `isSecureContext`; the surface Chromium's worker has on every page",
        file: 'src/lib/worker-globals.ts',
        token: 'export function removeSecureContextOnly(',
    },
} as const satisfies Record<string, Chokepoint>;
export type ChokepointId = keyof typeof CHOKEPOINTS;

/**
 * The library's own names on the sealed worker's global object (its guest API): the bridge (`bridge`, in-sandbox-script.ts),
 * the files (`sandboxFiles`, in-sandbox-files.ts), the view (`sandboxView`, in-sandbox-view.ts) and the fetch bridge's guest
 * side (`sandboxFetch`, in-sandbox-script.ts). test/e2e/sealed-reach.spec.ts holds that the worker's global object has
 * exactly these besides STRICT_WORKER_GLOBALS (and the entry's marker, ENTRY_DONE_PREFIX).
 */
export const LIBRARY_GUEST_GLOBALS = ['bridge', 'sandboxFiles', 'sandboxView', 'sandboxFetch'] as const;

/** A member of an interface's prototype, as the table names it. */
const prototypeMember = ([owner, member]: readonly [string, string]) => `${owner}.prototype.${member}`;

/**
 * The members of a kept global that are classified on their own, because they differ from their global's surface: the
 * static the prelude removes, and the secure-context-only members (SECURE_CONTEXT_ONLY). Every other member is its
 * global's.
 */
export const REACH_MEMBERS: readonly string[] = ['URL.createObjectURL', ...SECURE_CONTEXT_ONLY.members.map(prototypeMember)];

/** Every name of the table that only a secure context has: its globals, navigator members and members (SECURE_CONTEXT_ONLY). */
export const secureContextOnlyNames = (): string[] => [
    ...SECURE_CONTEXT_ONLY.globals,
    ...SECURE_CONTEXT_ONLY.navigator.map(member => `navigator.${member}`),
    ...SECURE_CONTEXT_ONLY.members.map(prototypeMember),
];

/** `import()`: syntax, which nothing at run time can take from the language. */
export const DYNAMIC_IMPORT = 'import()';

/**
 * The phases of an import (TC39 proposals an engine may run behind a flag): syntax too, which the build refuses with
 * `import()` (entry-imports.ts; BD7:CHL-1).
 */
export const IMPORT_PHASES = ['import.source()', 'import.defer()'] as const;

/** Every import expression: `import()` and its phases. */
export const IMPORT_EXPRESSIONS: readonly string[] = [DYNAMIC_IMPORT, ...IMPORT_PHASES];

/** Where a name is found. */
export const REACH_DOMAINS = ['global', 'navigator', 'library', 'member', 'syntax', 'element', 'attribute', 'loadKind', 'hostPass'] as const;
export type ReachDomain = (typeof REACH_DOMAINS)[number];

/**
 * The realm a domain belongs to: the guest's worker, the view, or the host page's own, where the element runs the passes
 * over guest content a sealed build makes (HOST_PASSES, host-passes.ts; BD7:LIM-1): the third realm that handles guest
 * content, where the browser consults the host page's policy for what the host realm parses or loads.
 */
export const REACH_SIDES = ['worker', 'view', 'host'] as const;
export type ReachSide = (typeof REACH_SIDES)[number];
const SIDE_OF: Readonly<Record<ReachDomain, ReachSide>> = {
    global: 'worker', navigator: 'worker', library: 'worker', member: 'worker', syntax: 'worker',
    element: 'view', attribute: 'view', loadKind: 'view', hostPass: 'host',
};
export const sideOf = (domain: ReachDomain): ReachSide => SIDE_OF[domain];

export interface ReachName {
    readonly name: string;
    readonly domain: ReachDomain;
}

const namespaces = ['html', 'svg', 'mathml'] as const;

/** The view's attribute names: `ns:*@name` for one on every element of a namespace, `ns:element@name` for one element's. */
function attributeNames(): string[] {
    const names: string[] = [];
    for (const ns of namespaces) for (const pattern of ['data-*', 'aria-*']) names.push(`${ns}:*@${pattern}`);
    for (const name of RENDER_ATTRIBUTES.html) names.push(`html:*@${name}`);
    for (const [element, attributes] of Object.entries(RENDER_ATTRIBUTES.htmlElements)) {
        for (const name of attributes) names.push(`html:${element}@${name}`);
    }
    for (const name of RENDER_ATTRIBUTES.svg) names.push(`svg:*@${name}`);
    for (const name of RENDER_ATTRIBUTES.svgLink) names.push(`svg:a@${name}`);
    for (const name of RENDER_ATTRIBUTES.mathml) names.push(`mathml:*@${name}`);
    return names;
}

/** The syntax that reaches a compiler: the import expressions, and each function kind's constructor (CODE_FROM_STRING_SINKS). */
function syntaxNames(): string[] {
    const names: string[] = [...IMPORT_EXPRESSIONS];
    for (const [id, sink] of Object.entries(CODE_FROM_STRING_SINKS)) {
        if (sink.kind === 'function-kind') names.push(id);
    }
    return names;
}

/** Every name a sealed guest can reach, from the lists the code keeps. */
export function sealedReachNames(): ReachName[] {
    const names: ReachName[] = [];
    const add = (domain: ReachDomain, list: Iterable<string>) => {
        for (const name of list) names.push({ name, domain });
    };
    add('global', WORKER_GLOBALS);
    add('navigator', WORKER_NAVIGATOR_MEMBERS.map(member => `navigator.${member}`));
    add('library', LIBRARY_GUEST_GLOBALS);
    add('member', REACH_MEMBERS);
    add('syntax', syntaxNames());
    for (const ns of namespaces) add('element', RENDER_ELEMENTS[ns].map(element => `${ns}:${element}`));
    add('attribute', attributeNames());
    add('loadKind', Object.keys(VIEW_LOAD_KINDS).map(kind => `load:${kind}`));
    add('hostPass', hostPassNames());
    return names;
}

/** The passes of the host realm over guest content a sealed build runs, as the table names them: `host:<row of HOST_PASSES>`. */
const hostPassNames = (): string[] => sealedHostPasses().map(id => `host:${id}`);

/** A string of names separated by white space, as a list. */
const words = (text: string): readonly string[] => text.trim().split(/\s+/);

export interface Surface {
    readonly side: ReachSide;
    /** What the names of this surface can do. */
    readonly what: string;
    readonly names: readonly string[];
}

/** What each name can do: every name of sealedReachNames() is in exactly one surface. */
export const SURFACES = {
    // ---- the worker
    language: {
        side: 'worker',
        what: "the language's values and functions, and the platform's that compute on their arguments alone",
        names: words(`
            globalThis Infinity NaN undefined isFinite isNaN parseFloat parseInt decodeURI decodeURIComponent encodeURI
            encodeURIComponent escape unescape Object Array Number Boolean String Symbol BigInt RegExp Promise Proxy Reflect JSON
            Math Iterator Error AggregateError EvalError RangeError ReferenceError SyntaxError TypeError URIError SuppressedError
            InternalError ArrayBuffer DataView Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array
            Uint32Array Float16Array Float32Array Float64Array BigInt64Array BigUint64Array Map Set WeakMap WeakSet WeakRef
            FinalizationRegistry DisposableStack AsyncDisposableStack atob btoa DOMException QuotaExceededError
            DOMStringList`),
    },
    clock: { side: 'worker', what: "dates, times and locales: the profile's time zone and locale", names: words('Date Intl Temporal') },
    isolation: {
        side: 'worker',
        what: "wait on and change memory shared between agents, which cross-origin isolation decides; on a plain typed array, reads and writes as an index makes them, and `wait` throws (the worker has no `SharedArrayBuffer`: ONE_AGENT_ABSENT)",
        names: words('Atomics'),
    },
    code: {
        side: 'worker',
        what: 'compile a string as code: `eval`, `Function` and the constructor of every function kind',
        names: words(`eval Function ${syntaxNames().filter(name => !IMPORT_EXPRESSIONS.includes(name)).join(' ')}`),
    },
    timers: { side: 'worker', what: 'schedule a handler, and compile it when it is a string', names: words('setTimeout setInterval') },
    dynamicImport: { side: 'worker', what: 'load and run a module by URL, in any phase', names: IMPORT_EXPRESSIONS },
    scheduling: {
        side: 'worker',
        what: 'schedule work the guest gives as a function',
        names: words('clearTimeout clearInterval queueMicrotask requestAnimationFrame cancelAnimationFrame scheduler Scheduler TaskController TaskSignal TaskPriorityChangeEvent'),
    },
    webAssembly: { side: 'worker', what: 'compile bytes as code', names: ['WebAssembly'] },
    scope: {
        side: 'worker',
        what: "the worker's own scope: its global object, origin, URL, name, navigator and end",
        names: words('self location origin name close isSecureContext DedicatedWorkerGlobalScope WorkerGlobalScope WorkerLocation navigator WorkerNavigator'),
    },
    events: {
        side: 'worker',
        what: "events and the worker's error handlers: values the guest makes or the platform dispatches in its realm",
        names: words('onerror onrejectionhandled onunhandledrejection onlanguagechange onoffline ononline reportError Event CustomEvent ErrorEvent MessageEvent ProgressEvent PromiseRejectionEvent CloseEvent'),
    },
    listeners: { side: 'worker', what: 'listen for an event the platform dispatches, `securitypolicyviolation` included', names: ['EventTarget'] },
    violationEvent: { side: 'worker', what: "a CSP violation's fields, the refusing policy's text among them", names: ['SecurityPolicyViolationEvent'] },
    console: { side: 'worker', what: "log lines, which the library relays to the element", names: ['console'] },
    requests: {
        side: 'worker',
        what: 'make a request: absent from the sealed worker (sealed mode has no network), kept by strict mode behind its request gate',
        names: NETWORK_WORKER_GLOBALS,
    },
    importScripts: { side: 'worker', what: 'load and run a classic script by URL', names: ['importScripts'] },
    fetchValues: { side: 'worker', what: 'values of a request and its response, which make no request', names: words('Request Response Headers FormData AbortController AbortSignal') },
    messaging: { side: 'worker', what: 'post a value to another agent, or clone one: a port, a channel of its origin, a clone (AGENT_MESSAGING)', names: Object.keys(AGENT_MESSAGING) },
    originStorage: {
        side: 'worker',
        what: "storage and coordination keyed to the realm's origin: databases, locks, broadcast channels",
        names: words(`indexedDB IDBCursor IDBCursorWithValue IDBDatabase IDBFactory IDBIndex IDBKeyRange IDBObjectStore IDBOpenDBRequest
            IDBRecord IDBRequest IDBTransaction IDBVersionChangeEvent Lock LockManager navigator.locks`),
    },
    bytes: {
        side: 'worker',
        what: 'bytes, text, streams and URLs as values',
        names: words(`Blob File FileList FileReader FileReaderSync URL URLSearchParams URLPattern TextDecoder TextEncoder
            TextDecoderStream TextEncoderStream CompressionStream DecompressionStream ReadableStream ReadableStreamDefaultReader
            ReadableStreamBYOBReader ReadableStreamBYOBRequest ReadableStreamDefaultController ReadableByteStreamController
            WritableStream WritableStreamDefaultWriter WritableStreamDefaultController TransformStream
            TransformStreamDefaultController ByteLengthQueuingStrategy CountQueuingStrategy`),
    },
    crypto: { side: 'worker', what: 'random values, hashes, keys and ciphers', names: words('Crypto CryptoKey SubtleCrypto crypto Crypto.prototype.subtle Crypto.prototype.randomUUID') },
    performance: {
        side: 'worker',
        what: "the worker's own timeline and clock",
        names: words(`performance Performance PerformanceEntry PerformanceMark PerformanceMeasure PerformanceObserver
            PerformanceObserverEntryList PerformanceResourceTiming PerformanceServerTiming
            PerformanceResourceTiming.prototype.serverTiming`),
    },
    graphics: {
        side: 'worker',
        what: 'geometry, images and drawing on an OffscreenCanvas, from values the guest holds (no URL)',
        names: words(`DOMMatrix DOMMatrixReadOnly DOMPoint DOMPointReadOnly DOMQuad DOMRect DOMRectReadOnly ImageData ImageBitmap
            ImageBitmapRenderingContext OffscreenCanvas OffscreenCanvasRenderingContext2D CanvasGradient CanvasPattern Path2D
            TextMetrics WebGLRenderingContext WebGL2RenderingContext WebGLActiveInfo WebGLBuffer WebGLContextEvent
            WebGLFramebuffer WebGLObject WebGLProgram WebGLQuery WebGLRenderbuffer WebGLSampler WebGLShader
            WebGLShaderPrecisionFormat WebGLSync WebGLTexture WebGLTransformFeedback WebGLUniformLocation
            WebGLVertexArrayObject createImageBitmap`),
    },
    codecs: {
        side: 'worker',
        what: 'encode and decode media the guest holds as bytes, and ask what the device decodes',
        names: words(`AudioData AudioDecoder AudioEncoder EncodedAudioChunk EncodedVideoChunk VideoColorSpace VideoDecoder VideoEncoder
            VideoFrame ImageDecoder ImageTrack ImageTrackList MediaCapabilities navigator.mediaCapabilities`),
    },
    device: {
        side: 'worker',
        what: 'what the navigator says of the browser, the device and the profile',
        names: words(`navigator.appCodeName navigator.appName navigator.appVersion navigator.platform navigator.product
            navigator.userAgent navigator.language navigator.languages navigator.onLine navigator.hardwareConcurrency
            navigator.deviceMemory navigator.globalPrivacyControl navigator.gpu`),
    },
    bridge: { side: 'worker', what: "call the embedder's exposed methods and expose the guest's", names: ['bridge'] },
    files: { side: 'worker', what: "read the registered files, and write the guest's own", names: ['sandboxFiles'] },
    viewApi: { side: 'worker', what: 'render markup into the view, set what `set()` admits, and hear the events the view forwards', names: ['sandboxView'] },
    fetchBridge: { side: 'worker', what: "the fetch bridge's guest side", names: ['sandboxFetch'] },
    preludeRemoved: { side: 'worker', what: 'mint a `blob:` URL of bytes the guest holds', names: ['URL.createObjectURL'] },

    // ---- the view: elements
    markup: {
        side: 'view',
        what: 'text, structure, tables, lists, form widgets that only show a value, and SVG and MathML that draw: no load, URL or style of their own',
        names: words(`
            html:address html:article html:aside html:footer html:header html:h1 html:h2 html:h3 html:h4 html:h5 html:h6 html:hgroup
            html:main html:nav html:section html:search html:blockquote html:dd html:div html:dl html:dt html:figcaption html:figure
            html:hr html:li html:menu html:ol html:p html:pre html:ul html:abbr html:b html:bdi html:bdo html:br html:cite html:code
            html:data html:dfn html:em html:i html:kbd html:mark html:q html:s html:samp html:small html:span html:strong html:sub
            html:sup html:time html:u html:var html:del html:ins html:map html:table html:caption html:colgroup html:col html:tbody
            html:thead html:tfoot html:tr html:td html:th html:label html:datalist html:optgroup html:option html:output
            html:progress html:meter html:fieldset html:legend
            svg:svg svg:g svg:defs svg:symbol svg:title svg:desc svg:rect svg:circle svg:ellipse svg:line svg:polyline svg:polygon
            svg:path svg:text svg:tspan svg:linearGradient svg:radialGradient svg:stop svg:clipPath svg:mask svg:pattern
            mathml:math mathml:semantics mathml:annotation mathml:merror mathml:mfrac mathml:mi mathml:mmultiscripts mathml:mn
            mathml:mo mathml:mover mathml:mpadded mathml:mphantom mathml:mprescripts mathml:mroot mathml:mrow mathml:ms
            mathml:mspace mathml:msqrt mathml:mstyle mathml:msub mathml:msubsup mathml:msup mathml:mtable mathml:mtd mathml:mtext
            mathml:mtr mathml:munder mathml:munderover mathml:none`),
    },
    loader: {
        side: 'view',
        what: 'an element that loads what its URL attribute names (each classified with that attribute and its load kind)',
        names: words('html:img html:picture html:source html:video html:audio html:track html:link'),
    },
    hyperlink: { side: 'view', what: 'a link the user can follow', names: words('html:a html:area svg:a') },
    form: { side: 'view', what: 'a form and the controls the user types into or presses', names: words('html:form html:input html:button html:select html:textarea') },
    disclosure: { side: 'view', what: 'a widget the user opens and closes', names: words('html:details html:summary html:dialog') },
    styleElement: { side: 'view', what: "a stylesheet of the guest's, as an element", names: words('html:style svg:style') },

    // ---- the view: attributes
    styleAttribute: { side: 'view', what: "an inline style of the guest's", names: words('html:*@style svg:*@style mathml:*@style') },
    urlAttribute: {
        side: 'view',
        what: 'a URL the view loads: a registered file (a `blob:` URL the view minted) or a network URL',
        names: words('html:img@src html:img@srcset html:source@src html:source@srcset html:video@src html:video@poster html:audio@src html:track@src html:link@href'),
    },
    linkHref: { side: 'view', what: "a hyperlink's destination", names: words('html:a@href html:area@href svg:a@href svg:a@xlink:href mathml:*@href') },
    referrerPolicyAttribute: {
        side: 'view',
        what: "an element's referrer policy",
        names: words('html:a@referrerpolicy html:area@referrerpolicy html:img@referrerpolicy html:link@referrerpolicy svg:a@referrerpolicy'),
    },
    linkRelation: { side: 'view', what: "a `<link>`'s relation, which decides what it loads", names: ['html:link@rel'] },
    autoplay: { side: 'view', what: 'start media without the user', names: words('html:video@autoplay html:audio@autoplay') },
    mediaControls: {
        side: 'view',
        what: "the browser's own media controls (fullscreen, picture-in-picture, remote playback), which the user drives",
        names: words('html:video@controls html:audio@controls html:video@controlslist html:audio@controlslist'),
    },
    svgReference: { side: 'view', what: 'a reference from an SVG shape to a paint server, clip path or mask', names: words('svg:*@fill svg:*@stroke svg:*@clip-path svg:*@mask') },
    focusAttribute: { side: 'view', what: 'make an element focusable', names: words('html:*@tabindex svg:*@tabindex mathml:*@tabindex') },
    presentation: {
        side: 'view',
        what: 'how an element renders, what it means, how a control behaves or how a load its URL attribute names is made: no URL, load or style of its own',
        names: words(`
            html:*@data-* html:*@aria-* svg:*@data-* svg:*@aria-* mathml:*@data-* mathml:*@aria-*
            html:*@id html:*@class html:*@title html:*@lang html:*@dir html:*@hidden html:*@role html:*@translate html:*@inert
            html:*@spellcheck html:*@inputmode html:*@enterkeyhint html:*@autocapitalize
            html:a@rel html:a@hreflang html:a@type html:area@rel html:area@alt html:area@shape html:area@coords
            html:img@alt html:img@width html:img@height html:img@loading html:img@decoding html:img@fetchpriority
            html:img@usemap html:img@ismap html:source@type html:source@width
            html:source@height html:video@loop html:video@muted html:video@playsinline html:video@preload html:video@width
            html:video@height html:audio@loop html:audio@muted html:audio@preload html:track@kind html:track@srclang
            html:track@label html:track@default html:map@name html:link@type html:link@sizes
            html:ol@reversed html:ol@start html:ol@type html:li@value html:td@colspan html:td@rowspan html:td@headers
            html:th@colspan html:th@rowspan html:th@headers html:th@scope html:th@abbr html:col@span html:colgroup@span
            html:time@datetime html:data@value html:del@datetime html:ins@datetime html:form@name
            html:label@for html:input@type html:input@name html:input@value html:input@checked
            html:input@disabled html:input@readonly html:input@required html:input@placeholder html:input@min html:input@max
            html:input@step html:input@minlength html:input@maxlength html:input@pattern html:input@size html:input@multiple
            html:input@accept html:input@list html:input@form html:input@dirname html:input@alt
            html:button@type html:button@name html:button@value html:button@disabled html:button@form html:select@name
            html:select@multiple html:select@size html:select@disabled html:select@required html:select@form
            html:option@value html:option@selected html:option@disabled html:option@label
            html:optgroup@label html:optgroup@disabled html:textarea@name html:textarea@rows html:textarea@cols
            html:textarea@placeholder html:textarea@disabled html:textarea@readonly html:textarea@required html:textarea@maxlength
            html:textarea@minlength html:textarea@wrap html:textarea@form html:textarea@dirname
            html:fieldset@name html:fieldset@disabled html:fieldset@form html:output@for html:output@name html:output@form
            html:progress@value html:progress@max html:meter@value html:meter@min html:meter@max html:meter@low html:meter@high
            html:meter@optimum html:details@open html:details@name html:dialog@open
            svg:*@id svg:*@class svg:*@lang svg:*@role svg:*@xml:lang svg:*@xml:space svg:*@xmlns svg:*@xmlns:xlink
            svg:*@transform svg:*@transform-origin svg:*@x svg:*@y svg:*@width svg:*@height svg:*@cx svg:*@cy svg:*@r svg:*@rx
            svg:*@ry svg:*@x1 svg:*@y1 svg:*@x2 svg:*@y2 svg:*@d svg:*@points svg:*@pathLength svg:*@viewBox
            svg:*@preserveAspectRatio svg:*@dx svg:*@dy svg:*@rotate svg:*@textLength svg:*@lengthAdjust svg:*@fill-opacity
            svg:*@fill-rule svg:*@stroke-width svg:*@stroke-opacity svg:*@stroke-linecap svg:*@stroke-linejoin
            svg:*@stroke-miterlimit svg:*@stroke-dasharray svg:*@stroke-dashoffset svg:*@opacity svg:*@color svg:*@display
            svg:*@visibility svg:*@overflow svg:*@font-family svg:*@font-size svg:*@font-size-adjust svg:*@font-weight
            svg:*@font-style svg:*@font-variant svg:*@font-stretch svg:*@text-anchor svg:*@dominant-baseline
            svg:*@alignment-baseline svg:*@baseline-shift svg:*@letter-spacing svg:*@word-spacing svg:*@text-decoration
            svg:*@writing-mode svg:*@direction svg:*@unicode-bidi svg:*@clip-rule svg:*@stop-color svg:*@stop-opacity
            svg:*@color-interpolation svg:*@shape-rendering svg:*@text-rendering svg:*@vector-effect svg:*@paint-order
            svg:*@pointer-events svg:*@mix-blend-mode svg:*@isolation svg:*@gradientUnits svg:*@gradientTransform
            svg:*@spreadMethod svg:*@fx svg:*@fy svg:*@fr svg:*@offset svg:*@clipPathUnits svg:*@maskUnits
            svg:*@maskContentUnits svg:*@patternUnits svg:*@patternContentUnits svg:*@patternTransform svg:*@type
            svg:a@rel
            mathml:*@id mathml:*@class mathml:*@dir mathml:*@xmlns mathml:*@displaystyle mathml:*@mathbackground
            mathml:*@mathcolor mathml:*@mathsize mathml:*@mathvariant mathml:*@scriptlevel mathml:*@display mathml:*@alttext
            mathml:*@fence mathml:*@form mathml:*@largeop mathml:*@lspace mathml:*@maxsize mathml:*@minsize
            mathml:*@movablelimits mathml:*@rspace mathml:*@separator mathml:*@stretchy mathml:*@symmetric mathml:*@accent
            mathml:*@accentunder mathml:*@linethickness mathml:*@depth mathml:*@height mathml:*@width mathml:*@voffset
            mathml:*@columnspan mathml:*@rowspan mathml:*@encoding`),
    },
    mediaQuery: {
        side: 'view',
        what: "a media query or condition the view evaluates against its own media features (the colour scheme, the resolution, the display mode and the rest): which source, stylesheet or slot size applies",
        names: words('html:source@media html:link@media html:style@media svg:*@media html:img@sizes html:source@sizes'),
    },

    // ---- the view: load kinds
    loadKind: { side: 'view', what: "a load of a registered file the view makes (a `blob:` URL it minted), checked against its kind's directive", names: Object.keys(VIEW_LOAD_KINDS).map(kind => `load:${kind}`) },

    // ---- the host realm: the passes over guest content a sealed build runs
    hostPass: { side: 'host', what: "a pass of the element's host code over guest content (`html`, the entry, the files, the guest's frames), in the host page's realm and on its thread", names: hostPassNames() },
} as const satisfies Record<string, Surface>;
export type SurfaceId = keyof typeof SURFACES;

/** A cell: what a name, a surface or a side is to one row. */
export type Cell =
    | { readonly relation: 'none'; readonly why: string }
    | { readonly relation: 'neutralised'; readonly by: readonly ChokepointId[]; readonly why: string }
    | { readonly relation: 'remains'; readonly residuals: readonly string[]; readonly why: string };

const none = (why: string): Cell => ({ relation: 'none', why });
const neutralised = (by: readonly ChokepointId[], why: string): Cell => ({ relation: 'neutralised', by, why });
const remains = (residuals: readonly string[], why: string): Cell => ({ relation: 'remains', residuals, why });

/** A row's column: the cells of the surfaces (or single names, or a side) that relate to it; every other is `none`, for `rest`. */
export interface Column {
    readonly rest: string;
    readonly cells: Readonly<Record<string, Cell>>;
    /** `permissionsPolicy` only: every feature the view's document allows, and what it is to a sealed guest (VIEW_FEATURES). */
    readonly features?: Readonly<Record<string, Cell>>;
}

// Cells several columns share.
/** The coep cell of each name that posts or clones a value: the one agent, and why the name reaches no other that runs guest code. */
const AGENT_MESSAGING_CELLS: Readonly<Record<string, Cell>> = (() => {
    const cells: Record<string, Cell> = {};
    for (const [name, why] of Object.entries(AGENT_MESSAGING)) cells[name] = neutralised(['oneAgent'], why);
    return cells;
})();
const STRINGS_REFUSED = neutralised(['codeFromStringRefusal'], "a string never reaches the platform's compiler, so no policy of the inherited list is asked");
const IMPORT_REFUSED = neutralised(['entryImportRefusal'], 'no worker runs an entry that calls it, so no policy is asked');
const NO_IMPORT_SCRIPTS = neutralised(['strictWorkerAllowlist'], 'the sealed worker does not have it');
const NO_WEBASSEMBLY = neutralised(['webAssemblyRemoval'], "the sealed worker does not have it, so no `'wasm-unsafe-eval'` check is made");
const REQUESTS_ABSENT = neutralised(['sealedWorkerAllowlist'], 'the sealed worker does not have it (sealed mode has no network), so no request is made');
const NO_FETCH_BRIDGE = neutralised(['sealedFetchRefusal'], 'refused in the guest; nothing reaches the host');
const NO_GUEST_URL = neutralised(['createObjectUrlRemoval'], 'the sealed worker does not have it');
const SECURE_CONTEXT_REMOVED = neutralised(['secureContextRemoval'], 'only a secure context has it: the sealed worker does not, on any engine and whatever the host page');
const VIEW_RUNS_NO_GUEST_CODE = neutralised(['viewPolicy', 'viewViolationRelay'], "the host page's policy does not reach the served view; the checks of a policy on the served file's response raise violations in the view, which runs no guest code and relays no policy text");
const NO_NETWORK_RENDERED = neutralised(['urlKeepRule', 'rendererUrlDrop', 'cssUrlDrop', 'inertHref'], 'what it renders keeps no URL but a registered file\'s, in markup or CSS, and no link navigates');
const VIEW_FOCUS_ON_TEARDOWN = neutralised(['teardownDetach'], 'a focused element of the view makes the browser dispatch focus and blur into the host page when the frame goes');
// The guest's styles, applied through the CSSOM: no check of the host page's `style-src`, so no refusal, violation or report.
const STYLE_ATTRIBUTE_CSSOM = neutralised(['styleEncoding', 'cssomDeclaration'], "the view applies its text as the element's declaration: no inline style, so no check of the host page's `style-src`");
const STYLE_ELEMENT_CSSOM = neutralised(['styleEncoding', 'adoptedSheets'], 'the view applies its text as an adopted constructed stylesheet: no inline style, so no check of the host page\'s `style-src`');
const STYLES_CSSOM = neutralised(['styleEncoding', 'cssomDeclaration', 'adoptedSheets'], 'what it renders: its style attributes and `<style>`s, each applied through the CSSOM');
// The guest's CSS against the host page's scroll position: it moves no focus, and places the field and the caret that the
// user's key reveals (the residual userKeys; BD12:EMBEDDER-1, BD12:EMBEDDER-3).
const CSS_CARET = "CSS moves no focus, and a scroll it sets (`scroll-snap`, `scroll-padding`) is the view's own scrollers'; a rule places the field the user is in, or the caret inside it (`:focus`, `:has(:focus)`, an animation, `padding-top`), where their key has the browser reveal the caret through the host page, and places a control (`:focus`, `:focus-within`, `:has(:focus)`, `:active`) where the engine reveals it at the user's press or drop whatever the view asks";
const TAB_REVEAL = "the user's own Tab reveals the control it lands on through the host page, as in any frame, wherever in its box the guest placed it";
const TEXT_CONTROL_CARET = "a press on it is focused by the view first, without a scroll, so the browser's own focus and its controls' (a search field's clear button, a number field's spin button) scroll nothing, wherever a `:focus` rule moves it, but where the engine reveals it whatever the view asks: Chromium's press on a date or time input, which focuses its field with a scroll, and Firefox's drop of the view's own drag into a field, which reveals the caret (unpreventableReveal); a form's validation never focuses it (`novalidate` on every form); the user's key in it once focused has the browser reveal its caret through the host page, wherever in its box the guest placed the control and the caret";

// What the guest's styles load: only the URLs the one rule keeps (BD7:ISO-1), so only a registered file's `blob:` URL.
const STYLE_LOADS = remains(['blobLoads'], "every reference the URL rule does not keep becomes `\"\"` before the view applies the style (urlKeepRule, cssUrlDrop: whatever its scheme, so no report names one); a registered file it names loads as a `blob:` URL, under the directive of its kind of a policy on the served file's response");
const STYLE_VIOLATIONS = neutralised(['styleEncoding', 'cssomDeclaration', 'adoptedSheets', 'urlKeepRule', 'cssUrlDrop', 'viewViolationRelay'], "applied through the CSSOM, so no `style-src` check; every URL but a registered file's is dropped first, and a registered file's load that a policy on the served file's response refuses raises its violation in the view, which runs no guest code and relays no policy text");
const NO_CURSOR_IMAGE_OF_ITS_OWN = neutralised(['urlKeepRule', 'cssUrlDrop'], "a `cursor` image it names is no URL the view minted for it (only a registered stylesheet's reference to a registered file is), so the reference becomes `\"\"` before it is applied");
// What the guest's CSS reads of the host page's presentation through the view's media features (hostPresentation).
const MEDIA_RULES = remains(['hostColorScheme', 'hostZoom', 'hostFullscreen', 'hostPrint'], "its `@media` rules evaluate the view's media features, and the guest reads the layout they give back: `prefers-color-scheme` follows the host page's scheme on Firefox, `resolution` its zoom on Chromium, `display-mode` its fullscreen on Chromium and Firefox, and `print` matches while the host page is printed");
const SRCSET_DENSITY = remains(['hostZoom'], "a density descriptor (`2x`) chooses a registered image by the view's device pixel ratio, which the host page's zoom scales on Chromium; the guest reads the image it got back as layout");
const NO_NETWORK_IN_CSS = neutralised(['urlKeepRule', 'cssUrlDrop'], "CSS keeps no URL but a registered file's `blob:` URL: no network URL");
// The host realm's passes (HOST_PASSES): none of them parses, loads or writes a sink the browser would check against the host
// page's policy; and none of them starts, loads or reads anything the other rows govern.
const HOST_PURE = neutralised(['hostPassRule'], "it hands nothing of the guest's to a parser, a loader or a sink of the host realm, so the browser checks none of it against the host page's policy (BD7:LIM-1)");
const HOST_NOTHING = none("it reads and builds strings and bytes in the host page's realm, and starts, loads and reads nothing this row governs");
/**
 * The attributes of the renderer's controls that constrain a value (`html:input@required` and the rest): only the browser's
 * interactive validation acts on them, by focusing the invalid control, and it never runs in the view (forcedNoValidate).
 */
const VALUE_CONSTRAINTS = ['type', 'required', 'pattern', 'min', 'max', 'step', 'minlength', 'maxlength'];
function constraintNames(): string[] {
    const names: string[] = [];
    for (const element of ['input', 'select', 'textarea']) {
        for (const attribute of RENDER_ATTRIBUTES.htmlElements[element] ?? []) if (VALUE_CONSTRAINTS.includes(attribute)) names.push(`html:${element}@${attribute}`);
    }
    return names;
}
// Every name that would make a request or load by URL, if the library let it: the rows a request reaches share these.
const REQUEST_MAKERS = { requests: REQUESTS_ABSENT, fetchBridge: NO_FETCH_BRIDGE, importScripts: NO_IMPORT_SCRIPTS, dynamicImport: IMPORT_REFUSED } as const;

// A feature the view allows that only script of the view's document reaches (an API of `document`, `navigator` or `window`,
// a fetch() option): the view runs no guest code, and the worker's allowlist has none of it.
const SCRIPT_ONLY = (what: string) => none(`${what}: only script of the view's document reaches it, and the view runs no guest code (the worker has no such name)`);
const NO_REQUEST = (what: string) => neutralised(['urlKeepRule', 'sealedWorkerAllowlist'], `${what}: rides on a network request, which the view never makes (it loads only the \`blob:\` URLs it minted) and the worker has no request maker to make`);

/**
 * Every feature the view's document allows (Chromium's `document.featurePolicy.allowedFeatures()`: the features whose
 * default allowlist is `*`, since the frames delegate none; Firefox and WebKit expose no such list), and what each is to a
 * sealed guest (BD7:ISO-3). test/e2e/view-permissions.spec.ts fails on a feature the engine allows that this does not name,
 * so a feature an engine adds is classified before it ships. Only picture-in-picture is reachable from markup, by the user
 * through a video's controls; the renderer turns it off on every video.
 */
export const VIEW_FEATURES: Readonly<Record<string, Cell>> = {
    'picture-in-picture': neutralised(['forcedMediaControls'], "every `<video>` the renderer keeps has `disablepictureinpicture`: its controls and context menu offer no picture-in-picture, and `requestPictureInPicture()` refuses; the host page's own policy decides nothing for it"),
    'private-state-token-issuance': SCRIPT_ONLY('a fetch() option of the Private State Token API'),
    'private-state-token-redemption': SCRIPT_ONLY('a fetch() option of the Private State Token API'),
    'storage-access': SCRIPT_ONLY('`document.requestStorageAccess()`'),
    'deferred-fetch-minimal': SCRIPT_ONLY('`fetchLater()`'),
    'sync-xhr': SCRIPT_ONLY("a document's synchronous `XMLHttpRequest`"),
    'gamepad': SCRIPT_ONLY('`navigator.getGamepads()` and the gamepad events'),
    'aria-notify': SCRIPT_ONLY('`ariaNotify()`'),
    'media-playback-while-not-visible': none("a media element that keeps playing while its page is not visible: only a user's play on its controls starts one (autoplay is off and the view runs no guest code), and it reads and sends nothing"),
    'ch-ua': NO_REQUEST('a client hint'),
    'ch-ua-mobile': NO_REQUEST('a client hint'),
    'ch-ua-platform': NO_REQUEST('a client hint'),
    'ch-ua-high-entropy-values': NO_REQUEST('a client hint, which also reaches script through `navigator.userAgentData`, which the view runs none of'),
    'ch-save-data': NO_REQUEST('a client hint'),
};

/** Every row of INHERITED_CONTEXT, and what each surface of the sealed guest is to it. */
export const SEALED_REACH = {
    cspScript: {
        rest: "compiles and loads no script: the host page's `script-src` is asked only for the library's bootstrap",
        cells: { host: HOST_PURE, code: STRINGS_REFUSED, timers: STRINGS_REFUSED, dynamicImport: IMPORT_REFUSED, importScripts: NO_IMPORT_SCRIPTS, webAssembly: NO_WEBASSEMBLY },
    },
    cspWorker: {
        rest: "starts no worker: the host page's `worker-src` is asked once, for the library's own `blob:` worker (no `Worker` or `SharedWorker` is on the allowlist)",
        cells: { host: HOST_NOTHING },
    },
    cspStyle: {
        rest: "applies no style the host page's `style-src` checks",
        cells: { host: HOST_PURE, styleElement: STYLE_ELEMENT_CSSOM, styleAttribute: STYLE_ATTRIBUTE_CSSOM, viewApi: STYLES_CSSOM },
    },
    cspBaseUri: {
        rest: "resolves no URL against the document's base",
        cells: {
            host: HOST_PURE,
            urlAttribute: neutralised(['baseCheck', 'urlKeepRule', 'rendererUrlDrop'], 'a registered path is resolved by the library, and every other URL is dropped: none is left to resolve against the base'),
            linkHref: neutralised(['inertHref', 'listedLinkMark'], 'the href is replaced before insertion, and a listed one is compared as a string: none is resolved'),
            ...REQUEST_MAKERS,
            viewApi: neutralised(['baseCheck', 'urlKeepRule', 'rendererUrlDrop', 'inertHref'], 'what it renders: its URL attributes and links'),
            scope: none("the worker's base is its own `blob:` URL, against which no relative URL resolves, never the document's (probe: test/e2e/sealed-reach.spec.ts)"),
        },
    },
    cspFetch: {
        rest: 'makes no request and no load',
        cells: {
            host: HOST_PURE,
            ...REQUEST_MAKERS,
            preludeRemoved: NO_GUEST_URL,
            urlAttribute: remains(['blobLoads'], "every URL but one the view minted is dropped before insertion, whatever its scheme (urlKeepRule, rendererUrlDrop); a registered file's `blob:` URL loads under the directive of its kind of a policy on the served file's response, never the host page's"),
            loadKind: remains(['blobLoads'], "the load of a registered file is checked against the directive of its kind of a policy on the served file's response, never the host page's"),
            styleElement: STYLE_LOADS,
            styleAttribute: STYLE_LOADS,
            linkRelation: neutralised(['linkRelations'], 'no relation that preloads, prefetches or preconnects is kept'),
            linkHref: neutralised(['inertHref', 'navigationCancel', 'listedLinkOpen'], "nothing is loaded by a link; a marked link's click has the host page open the embedder's own URL in a new tab, a navigation no fetch directive governs"),
            svgReference: neutralised(['urlKeepRule', 'svgLocalReferences'], 'a reference keeps only a fragment of the view, which loads nothing'),
            viewApi: remains(['blobLoads'], 'what it renders and sets: the registered files its markup and its styles name, every other URL dropped (urlKeepRule)'),
        },
    },
    cspPolicyText: {
        rest: "raises no violation of the host page's policy, and reads none",
        cells: {
            host: HOST_PURE,
            code: STRINGS_REFUSED,
            timers: STRINGS_REFUSED,
            webAssembly: NO_WEBASSEMBLY,
            ...REQUEST_MAKERS,
            preludeRemoved: NO_GUEST_URL,
            listeners: neutralised(['violationStop'], 'a listener of the guest never hears a trusted violation'),
            violationEvent: neutralised(['violationFieldBlanking'], 'every field reads blank, on an event of the platform or of the guest'),
            styleElement: STYLE_VIOLATIONS,
            styleAttribute: STYLE_VIOLATIONS,
            urlAttribute: VIEW_RUNS_NO_GUEST_CODE,
            loadKind: VIEW_RUNS_NO_GUEST_CODE,
            viewApi: VIEW_RUNS_NO_GUEST_CODE,
        },
    },
    cspReporting: {
        rest: 'raises no violation, so the browser sends no report',
        cells: {
            host: HOST_PURE,
            code: STRINGS_REFUSED,
            timers: STRINGS_REFUSED,
            webAssembly: NO_WEBASSEMBLY,
            ...REQUEST_MAKERS,
            preludeRemoved: NO_GUEST_URL,
            styleElement: remains(['blobLoads'], "applied through the CSSOM, so no `style-src` check (styleEncoding, adoptedSheets); every reference the URL rule does not keep becomes `\"\"` first, whatever its scheme (urlKeepRule, cssUrlDrop), so no report names one; a directive that refuses `blob:` reports a registered file's load, naming `blob`"),
            styleAttribute: remains(['blobLoads'], "applied through the CSSOM, so no `style-src` check (styleEncoding, cssomDeclaration); every reference the URL rule does not keep becomes `\"\"` first, whatever its scheme (urlKeepRule, cssUrlDrop), so no report names one; a directive that refuses `blob:` reports a registered file's load, naming `blob`"),
            urlAttribute: remains(['blobLoads'], "every URL but one the view minted is dropped before insertion, whatever its scheme (urlKeepRule), so no report names one; a directive that refuses `blob:` reports the registered file's load, naming `blob`"),
            svgReference: neutralised(['urlKeepRule', 'svgLocalReferences'], 'a reference keeps only a fragment of the view, which loads nothing'),
            loadKind: remains(['blobLoads'], "a directive that refuses `blob:` reports the load, naming `blob`"),
            viewApi: remains(['blobLoads'], 'what it renders and sets: the registered files its markup and its styles name, every other URL dropped (urlKeepRule; its styles are applied through the CSSOM: styleEncoding, cssomDeclaration, adoptedSheets)'),
        },
    },
    trustedTypesRequirement: {
        rest: 'hands no string to a Trusted Types sink: no element or attribute the renderer keeps is one (no script, handler, frame or srcdoc)',
        cells: {
            host: HOST_PURE,
            code: STRINGS_REFUSED,
            timers: STRINGS_REFUSED,
            importScripts: NO_IMPORT_SCRIPTS,
            viewApi: neutralised(['trustedTypesPolicy'], "its markup is parsed through the library's policy"),
        },
    },
    trustedTypesDefault: {
        rest: "runs in the guest's realm or the view, where the host page's default policy does not exist; the library's host code writes no string to a sink",
        cells: { host: HOST_PURE },
    },
    fileHeaders: {
        rest: "makes no load and raises no violation a policy on the served file's response could refuse or report",
        cells: {
            host: HOST_NOTHING,
            code: STRINGS_REFUSED,
            timers: STRINGS_REFUSED,
            webAssembly: NO_WEBASSEMBLY,
            ...REQUEST_MAKERS,
            preludeRemoved: NO_GUEST_URL,
            urlAttribute: remains(['lateFinding'], "every URL but one the view minted is dropped before insertion (urlKeepRule, rendererUrlDrop), so no report names one; a header that refuses a minted `blob:` load is the policy check's to see (policy-check.ts), before anything of the guest's is sent or once its violation comes"),
            loadKind: remains(['lateFinding'], "a registered file's load is a `blob:` URL the view minted: a header that refuses it refuses the check's admitted canary of its kind first (policy-check.ts), and the build ends"),
            styleElement: remains(['lateFinding'], "applied through the CSSOM, so no `style-src` check (styleEncoding, adoptedSheets); every reference the URL rule does not keep becomes `\"\"` first (urlKeepRule, cssUrlDrop); a registered file it names loads as a `blob:` URL, as `loadKind`"),
            styleAttribute: remains(['lateFinding'], "applied through the CSSOM, so no `style-src` check (styleEncoding, cssomDeclaration); every reference the URL rule does not keep becomes `\"\"` first (urlKeepRule, cssUrlDrop); a registered file it names loads as a `blob:` URL, as `loadKind`"),
            form: neutralised(['navigationCancel'], 'a submission is cancelled, and no form target is kept: no form navigates, so no `form-action` of any header, seen or not, is asked'),
            hyperlink: neutralised(['inertHref', 'navigationCancel'], 'a link navigates nowhere: no header is asked'),
            linkHref: neutralised(['inertHref', 'navigationCancel', 'listedLinkOpen'], "a link navigates nowhere; a marked link's click has the host page open the embedder's URL, which no policy of the file's governs"),
            svgReference: neutralised(['urlKeepRule', 'svgLocalReferences'], 'a reference keeps only a fragment of the view, which loads nothing'),
            viewApi: remains(['lateFinding'], 'what it renders and sets: the registered files its markup and its styles name, every other URL dropped (urlKeepRule), no form or link that navigates (navigationCancel)'),
        },
    },
    coep: {
        rest: 'reads nothing cross-origin isolation changes, and loads nothing an embedder policy checks (a `blob:` load is not cross-origin)',
        cells: {
            host: HOST_NOTHING,
            isolation: neutralised(['isolationRefusal', 'oneAgent', 'webAssemblyRemoval'], "no sandbox runs on a host page, or in a frame, that has what isolation unlocks, whatever its `crossOriginIsolated` reads (WebKit's frame of an isolated page reads false with the powers granted: the engine ledger's `nested-isolation-flag`); on one that has neither, the worker is the guest's one agent and has neither `SharedArrayBuffer` nor `WebAssembly` to make shared memory with, so `Atomics` reaches plain typed arrays alone and nothing isolation unlocks is the guest's, also where WebKit makes the worker read isolated under the served file's `require-corp` (probes: test/e2e/sealed-reach.spec.ts, test/e2e/worker-isolation.spec.ts, test/e2e/nested-isolation.spec.ts)"),
            ...AGENT_MESSAGING_CELLS,
            performance: neutralised(['isolationRefusal', 'oneAgent'], "no sandbox runs where the page or its frames have what isolation unlocks, whatever the flag reads, the isolated clock among it (WebKit's frame of an isolated page reads not isolated with a 0.02 ms step: refused by its `SharedArrayBuffer`), and the guest has no second agent to count with: the clock keeps the coarse resolution of a page that is not isolated: the guest's smallest step is the same with the served file's `require-corp` as without it on every engine, WebKit's isolated worker keeping its 1 ms step (probes: test/e2e/worker-isolation.spec.ts, test/e2e/nested-isolation.spec.ts)"),
        },
    },
    referrer: {
        rest: 'makes no request, so sends no referrer',
        cells: {
            host: HOST_PURE,
            ...REQUEST_MAKERS,
            viewApi: NO_NETWORK_RENDERED,
            urlAttribute: neutralised(['urlKeepRule', 'rendererUrlDrop', 'forcedNoReferrer'], 'no network URL is kept; a `blob:` load sends no referrer'),
            referrerPolicyAttribute: neutralised(['forcedNoReferrer'], "the guest's value is replaced"),
            linkHref: neutralised(['inertHref', 'navigationCancel', 'listedLinkOpen'], "a link navigates nowhere; a marked link's click has the host page open the embedder's own URL with `noreferrer`, which sends no referrer"),
            styleElement: NO_NETWORK_IN_CSS,
            styleAttribute: NO_NETWORK_IN_CSS,
        },
    },
    ancestorOrigins: {
        rest: "the row is a document's `location.ancestorOrigins`: the view runs no guest code, and the worker's `WorkerLocation` has no such member",
        cells: { host: HOST_NOTHING, scope: none("`WorkerLocation` has no `ancestorOrigins` on any engine (probe: test/e2e/sealed-reach.spec.ts)") },
    },
    documentOrigin: {
        rest: 'reads no origin, URL or storage',
        cells: {
            host: HOST_NOTHING,
            scope: neutralised(['originCheck'], "it reads the worker's own origin, `'null'`, and its own URL, `blob:null/<uuid>` (probe: test/e2e/sealed-reach.spec.ts)"),
            originStorage: neutralised(['originCheck'], "the opaque origin's own: a database or a lock is refused with a SecurityError (measured, BD5:ISO-1)"),
            'BroadcastChannel': neutralised(['originCheck'], "the opaque origin's own channels: a channel of the host page's of the same name never receives or delivers its messages (measured, BD5:ISO-1)"),
        },
    },
    cookies: {
        rest: 'makes no request, so carries no cookie',
        cells: {
            host: HOST_PURE,
            ...REQUEST_MAKERS,
            viewApi: NO_NETWORK_RENDERED,
            urlAttribute: neutralised(['urlKeepRule', 'rendererUrlDrop', 'forcedCrossorigin'], 'no network URL is kept, and no element load carries credentials; a `blob:` load carries no cookie'),
            linkHref: neutralised(['inertHref', 'navigationCancel', 'listedLinkOpen'], "a link navigates nowhere; a marked link's click has the host page open the embedder's own URL in a new top-level tab, which carries that site's cookies as a link of the host page's would: no request of the view's carries one"),
            styleElement: NO_NETWORK_IN_CSS,
            styleAttribute: NO_NETWORK_IN_CSS,
            loadKind: none('a `blob:` load is no network request and carries no cookie'),
        },
    },
    serviceWorker: {
        rest: 'makes no request a Service Worker could answer',
        cells: {
            host: HOST_PURE,
            ...REQUEST_MAKERS,
            viewApi: NO_NETWORK_RENDERED,
            urlAttribute: neutralised(['urlKeepRule', 'rendererUrlDrop', 'originCheck'], 'no network URL is kept, and the view is an opaque origin no Service Worker controls'),
            loadKind: none("a `blob:` URL is answered from the URL store, and the view's opaque origin has no Service Worker"),
        },
    },
    hostRealmGlobals: {
        rest: "runs no code of the library's in the host page's realm",
        cells: {
            host: none("it runs in the host page's realm with that realm's built-ins, which the guest can neither reach nor replace; what the host page itself replaces there is the embedder's own code"),
            bridge: neutralised(['brokerCapture'], "a call runs the embedder's method; the broker reads it through captured intrinsics"),
            files: neutralised(['brokerCapture'], 'a write reaches the host as a call of the broker'),
            viewApi: neutralised(['brokerCapture'], "what the view sends the host is read the same way"),
            console: neutralised(['logRelay'], 'a line becomes a `sandbox-log` event, never a call of the host page\'s `console`'),
            events: neutralised(['brokerCapture'], 'an uncaught error is relayed as a frame the host reads through captured intrinsics'),
        },
    },
    permissionsPolicy: {
        rest: 'uses no feature a permissions policy gates',
        cells: {
            host: HOST_NOTHING,
            autoplay: remains(['autoplayActivation'], "dropped by default (autoplaySwitch); with `allowAutoplay` the frame has no `autoplay` delegated and the guest hears no media event (noDelegation, viewEventList), but Firefox starts its audible media once the page has the user's activation, and its CSS reads `:playing` back as layout (OR-2026-12-18-autoplay-activation)"),
            mediaControls: neutralised(['forcedMediaControls', 'noDelegation'], "picture-in-picture and remote playback are off on every video and audio the renderer keeps, whatever the host page's policy (picture-in-picture is allowed in every frame by default, so delegating nothing does not turn it off); fullscreen is delegated to no frame"),
            isolation: neutralised(['isolationRefusal', 'oneAgent'], "`cross-origin-isolated` is the feature behind cross-origin isolation, which no sandbox runs on, and whose powers the guest's one agent cannot use"),
            viewApi: neutralised(['autoplaySwitch', 'forcedMediaControls', 'noDelegation', 'viewEventList'], 'what it renders: its media elements and their controls (what an `autoplay` attribute it writes starts with `allowAutoplay` is that cell\'s)'),
        },
        features: VIEW_FEATURES,
    },
    permissionState: {
        rest: "reads no browser state keyed to an origin or to the user's profile",
        cells: {
            // Every name of the allowlists that reads browser state keyed to an origin or to the user's profile, with what it
            // reads and why the guest learns nothing of the host page from it. The worker is a `blob:` worker of an opaque
            // origin, but an engine may still answer it from the host page's own record: WebKit answered
            // `navigator.permissions.query()` there with the host origin's grants (BD5:ISO-1), and Firefox's
            // `navigator.storage.estimate()` ended the caller's task without settling (BD5:ISO-2). So `navigator.permissions`,
            // `Permissions`, `PermissionStatus`, `navigator.storage` and `StorageManager` are not listed: no API a permission
            // gates exists in the worker, and the storage manager stores nothing in an opaque origin.
            // Measured in the sealed guest's worker on Chromium, Firefox and WebKit, with the host origin holding permission
            // grants, an IndexedDB database, a held Web Lock, `localStorage` and a `BroadcastChannel` listener, and without
            // them: each answer below was the same both ways (BD5:ISO-1). Every navigator member has its own cell here.
            'indexedDB': neutralised(['originCheck'], "the origin's databases: `open()`, `databases()` and `deleteDatabase()` give a SecurityError in the opaque origin on every engine; the host page's database is not visible"),
            'IDBFactory': neutralised(['originCheck'], "indexedDB's interface: as indexedDB"),
            'navigator.locks': neutralised(['secureContextRemoval', 'originCheck'], "the origin's Web Locks: secure-context only, so not in the sealed worker on any engine; in worker mode's, `query()` and `request()` give a SecurityError (Firefox, WebKit), and a lock the host page holds is not visible"),
            'Lock': neutralised(['secureContextRemoval', 'originCheck'], "navigator.locks's interface: as navigator.locks"),
            'LockManager': neutralised(['secureContextRemoval', 'originCheck'], "navigator.locks's interface: as navigator.locks"),
            'BroadcastChannel': neutralised(['originCheck'], "the origin's channels: the guest's opaque origin is its own, and a channel of the host page's (or of a plain sandboxed frame's) of the same name never receives or delivers its messages"),
            'navigator.mediaCapabilities': none('what the engine and the device decode: the same answer for any page'),
            'MediaCapabilities': none("navigator.mediaCapabilities's interface: as navigator.mediaCapabilities"),
            'navigator.gpu': none('the device: absent from the worker on every engine of the suite'),
            'navigator.deviceMemory': none('the device: absent from the worker on every engine of the suite'),
            'navigator.hardwareConcurrency': none('the device: the same for any page'),
            'navigator.language': none("the profile's language: the same for any page"),
            'navigator.languages': none("the profile's languages: the same for any page"),
            'Intl': none("the profile's locale and time zone: the same for any page"),
            'Date': none("the profile's time zone: the same for any page"),
            'Temporal': none("the profile's time zone: the same for any page"),
            'navigator.globalPrivacyControl': none("the profile's privacy setting (Firefox): the same for any page"),
            'navigator.onLine': none('the device: the same for any page'),
            'navigator.userAgent': none('the browser: the same for any page'),
            'navigator.appVersion': none('the browser: the same for any page'),
            'navigator.platform': none('the browser: the same for any page'),
            'navigator.appCodeName': none('a constant of the platform'),
            'navigator.appName': none('a constant of the platform'),
            'navigator.product': none('a constant of the platform'),
            'origin': none("the worker's own origin: `'null'`"),
            'location': none("the worker's own URL: `blob:null/<uuid>`"),
            'isSecureContext': none("the worker's own context: false on every engine and page (the `secureContext` row)"),
            'performance': none("the worker's own timeline: its own entries only"),
        },
    },
    secureContext: {
        rest: 'reads nothing that depends on whether the document is a secure context',
        // Every name whose presence or answer the secure context decides on an engine of the suite (SECURE_CONTEXT_ONLY): the
        // sealed worker has none of them and reads `isSecureContext` as false, so a host page on a URL that is not
        // potentially trustworthy and one on a loopback host give it the same names on every engine
        // (test/e2e/sealed-reach.spec.ts, which fails on any name that differs).
        cells: {
            host: HOST_NOTHING,
            ...Object.fromEntries(secureContextOnlyNames().map(name => [name, SECURE_CONTEXT_REMOVED])),
            'isSecureContext': neutralised(['secureContextRemoval'], 'reads false on every engine and page: the answer Chromium gives on every page'),
        },
    },
    uiSurfaces: {
        rest: 'reaches no shared surface of the browser: focus, the clipboard, history, top-level navigation, the host window',
        cells: {
            host: HOST_NOTHING,
            hyperlink: neutralised(['inertHref', 'navigationCancel', 'listedLinkMark', 'listedLinkOpen'], "a link navigates nowhere, and its href names nothing of the guest's; a marked one's click has the host page open a URL the embedder lists in a new tab, with no opener"),
            linkHref: neutralised(['inertHref', 'navigationCancel', 'listedLinkMark', 'listedLinkOpen'], "a link navigates nowhere, and its href names nothing of the guest's; a listed one marks the link, whose click has the host page open its own copy of that URL in a new tab, with no opener"),
            form: neutralised(['navigationCancel'], 'a submission is cancelled, and no form target is kept (no `action`, `formaction` or `target`)'),
            viewApi: neutralised(['viewFocusRule', 'inertHref', 'navigationCancel', 'listedLinkOpen'], "`set({ focus })` moves focus inside the view only while the view has the user's focus, and no link it renders navigates: a marked one's click has the host page open a URL the embedder lists"),
        },
    },
    autofill: {
        rest: 'is no field the browser fills, and carries no value of one to the guest',
        cells: {
            host: HOST_NOTHING,
            form: remains(['userField'], "no store of the browser matches its controls (controlNames, forcedAutocompleteOff), and what the browser or an extension writes into one reaches the guest only from the field the user is in, while they are in it; every other change is undone before anything is forwarded (valueModel)"),
            viewApi: remains(['userField', 'fieldPresence'], "what it renders: its form controls, whose values its events carry only as the user entered them (valueModel); and the layout it reads back (`rect`, scroll extents), which its CSS may tie to the browser's state of a field: which fields hold a value, never a value or its length"),
            styleElement: remains(['fieldPresence'], "its rules may name the browser's states of a field (`:autofill`, `:placeholder-shown`) and size a control by what it holds (`field-sizing`), which lays out which fields hold a value, never a value or its length"),
            styleAttribute: remains(['fieldPresence'], "a declaration may size a control by what it holds (`field-sizing`), which lays out which fields hold a value, never a value or its length"),
            linkRelation: remains(['fieldPresence'], "a linked stylesheet's rules may name the browser's states of a field, as a `<style>`'s may"),
            'html:button': neutralised(['valueModel', 'controlNames'], "a button's value and name are the guest's to the guest: no store fills one, and a value put into one is undone before it is forwarded"),
            'html:input@value': neutralised(['valueModel'], "a field's value reaches the guest only as the guest set it or as the user entered it into that field; any other is undone before it is forwarded"),
            'html:form': neutralised(['forcedAutocompleteOff', 'controlNames'], "a form of the view has `autocomplete='off'`, whatever the guest wrote, and its controls the view's names: the browser saves nothing typed into it, and matches none of its fields with a store"),
            ...Object.fromEntries(RENDER_NAMED_CONTROLS.map(control => [`html:${control}@name`, neutralised(['controlNames'], "the guest's name is read and replaced by the view's own, which no store of the browser holds anything under; the guest sees its own name back")])),
            'html:*@id': neutralised(['controlNames'], "every control has a name of the view's, so a browser that keys a nameless field by its id never keys a control of the view so"),
        },
    },
    insertion: {
        rest: 'is no control the browser inserts into, and carries nothing inserted to the guest',
        cells: {
            host: HOST_NOTHING,
            form: remains(['userPaste'], "its text controls take only what the user's own act in the view admits (viewInsertions): what they type, compose, delete and undo, what they paste by a key, the context menu or a primary press, and a drop of a drag the view's document started; the PRIMARY selection a middle press pastes where the view hears the press (a press on a media player's controls is that cell's), and a drag from outside the view, are cancelled before they apply, and an `input` past a `beforeinput` that could not be cancelled is undone (valueModel)"),
            viewApi: remains(['userPaste', 'mediaPrimaryPaste'], "what it renders: its controls, whose values its events carry only as the view admitted them (viewInsertions, valueModel), and its media players, whose controls raise no press to the view; it re-renders the player and refocuses its field (`set({ focus })`) as it likes"),
            mediaControls: remains(['mediaPrimaryPaste'], "the browser's controls of a `<video controls>` or `<audio controls>` raise no press or release to the view's document, so the view's latest act stays the user's earlier press in a field; with the player re-rendered and the field refocused between a middle press there and its release, Chromium on Linux pastes the PRIMARY selection into the field (OR-2026-12-18-media-primary-paste)"),
            'html:input@value': neutralised(['viewInsertions', 'valueModel'], "a field's value reaches the guest only as the guest set it or as the user's own act in the view inserted it"),
        },
    },
    undoHistory: {
        rest: "runs no edit command and is no field the user edits: the worker has no document, and the view calls no `execCommand`",
        cells: {
            host: HOST_NOTHING,
            form: remains(['userUndo', 'uncancellableUndo'], "its text fields are where the user's own undo and redo keys walk WebKit's undo history of the page, newest edit first, into the host page's fields and the page's other frames; with `allowUndo: false` the view cancels the keys and admits no undo (the Edit menu and touch gestures remain); the guest's code cannot run the command, and nothing of it reaches the guest"),
            viewApi: remains(['userUndo', 'uncancellableUndo'], "what it renders: its text fields and focusable elements, where the user's own undo and redo keys walk WebKit's undo history of the page unless `allowUndo: false`; no operation runs an edit command"),
        },
    },
    scrollPosition: {
        rest: "focuses nothing and scrolls no frame: the worker has no document, and the host realm's passes show nothing",
        // Every surface of the view, and the view's API, has a cell of its own here (test/unit/sealed-reach.test.ts), so a
        // surface added later is classified against this row before it ships.
        cells: {
            host: HOST_NOTHING,
            viewApi: remains(['userKeys', 'unpreventableReveal'], "`set({ focus })` focuses through the view's one focus function, with `preventScroll`, and reveals its target within the view only, never an input whose focus an engine scrolls whatever it asks (unpreventableFocusRefusal), and `set({ scroll })` assigns its element's own offset, never an ancestor's (viewFocusFunction): no operation scrolls the host page by itself. Where an operation places a field or a control (`set({ css })`, `render()`) is where the user's key in it reveals its caret, and where the engine reveals it at the user's press or drop, through the host page"),
            form: remains(['userKeys', 'unpreventableReveal'], `a form never runs the browser's interactive validation, which would focus an invalid control and scroll it into view (\`novalidate\` on every form, forcedNoValidate); a press on a control is focused by the view first, without a scroll, so the browser's own focus and a select's, a list box's or a search field's own focus on the press scroll nothing (pressFocus); a customizable select's picker, which the user's press opens in the top layer, has Chromium focus its option with a scroll by the picker's own offset, past the element's box (unpreventableReveal; OR-2026-12-12-fixed-picker, S111); a text control's caret, and a date or time input's field, are its own cells; ${TAB_REVEAL}`),
            'html:input': remains(['userKeys', 'unpreventableReveal'], TEXT_CONTROL_CARET),
            'html:textarea': remains(['userKeys', 'unpreventableReveal'], TEXT_CONTROL_CARET),
            'html:label': neutralised(['labelActivation', 'viewFocusFunction', 'unpreventableFocusRefusal'], "the user's click on a label is the view's to activate: the browser's own activation, which scrolls its control into view, is cancelled, and the view focuses the control through its focus function and clicks it; a date or time input it only clicks, since Chromium would scroll to its field whatever the focus asks"),
            'html:label@for': neutralised(['labelActivation', 'viewFocusFunction', 'unpreventableFocusRefusal'], "the control it names is focused by a click on its label only through the view's focus function, and never when it is a date or time input"),
            'html:select@size': neutralised(['pressFocus', 'viewFocusFunction'], "a list box: its own focus on a press, and the scroll to the option it selects, find the select focused by the view first, without a scroll, whatever a rule moves on its focus"),
            'html:select@multiple': neutralised(['pressFocus', 'viewFocusFunction'], "a list box: its own focus on a press, and the scroll to the option it selects, find the select focused by the view first, without a scroll, whatever a rule moves on its focus"),
            'html:option': remains(['unpreventableReveal'], "an option takes the focus in a select's picker: a customizable one (`appearance: base-select` on the select and its `::picker(select)`), which the user's press opens in the top layer where the guest's CSS places it, has Chromium focus its selected option with a scroll by the picker's own offset, with no bound but the host page's scroll range (OR-2026-12-12-fixed-picker, S111); the guest's own acts open no picker; a press on an option of a list box is focused on its select by the view first, without a scroll (pressFocus)"),
            ...Object.fromEntries(constraintNames().map(name => [name, neutralised(['forcedNoValidate'], "a constraint only the browser's interactive validation acts on, by focusing the invalid control: it never runs in the view; `:invalid` still matches")])),
            // a type is a constraint too (an email's, a url's): its cell is this one, which says both
            'html:input@type': remains(['unpreventableReveal'], "a type whose focus Chromium scrolls whatever `preventScroll` says (`date`, `month`, `week`, `time`, `datetime-local`): the user's press on one scrolls the host page to its field, and the view never focuses one itself (unpreventableFocusRefusal: the guest's `set({ focus })` is refused, a label's activation clicks without focusing); a type's constraint is one only the browser's interactive validation acts on, which never runs in the view (forcedNoValidate)"),
            hyperlink: remains(['userKeys'], `a press on the link is focused by the view first, without a scroll (pressFocus); no navigation to a fragment scrolls to an element, since every href is \`about:blank#\` and every click on a link is cancelled (inertHref, navigationCancel); ${TAB_REVEAL}`),
            linkHref: neutralised(['inertHref', 'navigationCancel'], "a fragment would scroll its target into view: every href is `about:blank#`, and every click on a link is cancelled"),
            focusAttribute: remains(['userKeys'], "an element it makes focusable is focused by a press on it through the view's focus, without a scroll (pressFocus), and by the user's own Tab, which scrolls it into view through the host page as in any frame"),
            markup: none("text, structure and widgets that only show a value: a press on one focuses nothing but through the view's focus, without a scroll (a label's activation is its own cell)"),
            disclosure: remains(['userKeys'], `a summary is focused by a press on it through the view's focus, without a scroll; a dialog's \`open\` attribute runs no focusing steps, and \`showModal()\` is a script's, which the view runs none of; ${TAB_REVEAL}`),
            loader: none("an element that loads: it takes no focus but a press on it, through the view's focus, without a scroll"),
            mediaControls: remains(['userKeys'], `the browser's media controls are the user's, pressed under the pointer, the element focused by the view first, without a scroll; fullscreen is delegated to no frame; ${TAB_REVEAL}`),
            styleElement: remains(['userKeys', 'unpreventableReveal'], CSS_CARET),
            styleAttribute: remains(['userKeys', 'unpreventableReveal'], CSS_CARET),
            'load:style': remains(['userKeys', 'unpreventableReveal'], CSS_CARET),
            urlAttribute: none('a URL the view loads: it moves no focus'),
            referrerPolicyAttribute: none("a load's referrer policy: it moves no focus"),
            linkRelation: none("a `<link>`'s relation: it moves no focus"),
            autoplay: none('media that starts: it moves no focus'),
            svgReference: none('a paint, clip or mask reference: it moves no focus'),
            presentation: none('how an element renders, what it means or how a control behaves: it moves no focus (a label\'s `for` and a control\'s constraints have cells of their own)'),
            mediaQuery: none('a media query: it chooses a source, a stylesheet or a size, and moves no focus'),
            loadKind: none('a load of a registered file: it moves no focus'),
        },
    },
    eventDispatch: {
        rest: "the row's events are the host page's own, dispatched when the element removes its frames, whatever the guest holds",
        cells: {
            host: HOST_NOTHING,
            hyperlink: VIEW_FOCUS_ON_TEARDOWN,
            form: VIEW_FOCUS_ON_TEARDOWN,
            disclosure: VIEW_FOCUS_ON_TEARDOWN,
            focusAttribute: VIEW_FOCUS_ON_TEARDOWN,
            viewApi: VIEW_FOCUS_ON_TEARDOWN,
        },
    },
    hostWindow: {
        rest: "asks nothing of the window: it has no layout of its own that the browser defers until the host page scrolls near it",
        cells: {
            host: HOST_NOTHING,
            'html:img@loading': remains(['lazyImage'], "`loading=\"lazy\"` defers the image's load until the host page scrolls near it, which the guest reads back as layout"),
            viewApi: remains(['lazyImage', 'contentVisibility'], "what it renders (an image with `loading`) and sets (`content-visibility`), and the layout it reads back (`rect`, scroll extents)"),
            styleElement: remains(['contentVisibility'], "its rules may set `content-visibility: auto`, which lays an element out when the host page scrolls near it"),
            styleAttribute: remains(['contentVisibility'], "a declaration may set `content-visibility: auto`, which lays an element out when the host page scrolls near it"),
            linkRelation: remains(['contentVisibility'], "a linked stylesheet's rules may set `content-visibility: auto`, as a `<style>`'s may"),
        },
    },
    cursorImage: {
        rest: "names no cursor: the pointer's image is a property of CSS, which the cells below hold",
        cells: {
            host: HOST_NOTHING,
            viewApi: NO_CURSOR_IMAGE_OF_ITS_OWN,
            styleElement: NO_CURSOR_IMAGE_OF_ITS_OWN,
            styleAttribute: NO_CURSOR_IMAGE_OF_ITS_OWN,
            linkRelation: remains(['imageAcrossEdge'], "a registered stylesheet the guest links may set `cursor: url(<a registered image>)`: the view mints the image's URL for it"),
            'load:image': remains(['imageAcrossEdge'], "the image a `cursor` names is a load of a registered file of the image kind"),
        },
    },
    hostPresentation: {
        rest: "evaluates no media feature: only the view's CSS and the attributes that hold a media query do",
        cells: {
            host: HOST_NOTHING,
            styleAttribute: none("a declaration holds no media query; a colour it resolves by the colour scheme (`light-dark()`) is paint, which the guest reads no layout of"),
            styleElement: MEDIA_RULES,
            linkRelation: MEDIA_RULES,
            'load:style': MEDIA_RULES,
            mediaQuery: remains(['hostColorScheme', 'hostZoom', 'hostFullscreen', 'hostPrint'], "its query chooses a source, a stylesheet or a size by the view's media features, which the guest reads back as layout: `prefers-color-scheme` follows the host page's scheme on Firefox, `resolution` its zoom on Chromium, `display-mode` its fullscreen on Chromium and Firefox, and `print` matches while the host page is printed"),
            'html:img@loading': remains(['hostPrint'], "Chromium loads a lazy image for a print of the host page, which the guest reads back as layout"),
            'html:img@srcset': SRCSET_DENSITY,
            'html:source@srcset': SRCSET_DENSITY,
            viewApi: remains(['hostColorScheme', 'hostZoom', 'hostFullscreen', 'hostPrint'], "what it renders (its `<style>`s, linked stylesheets, `media` and `sizes` attributes, a `srcset`'s densities, a lazy image) evaluates the view's media features and is laid out again for a print, and it reads the layout back (`rect`, scroll extents)"),
        },
    },
    thread: {
        rest: 'runs on the worker\'s own thread; what it sends the view is charged to the view\'s budgets',
        cells: {
            host: remains(['hostPasses'], "it runs on the host page's thread, linear in what it takes, which a cap of the library's bounds (HOST_PASSES `cost`)"),
            view: remains(['viewRendering'], "rendered in the view, on the host page's thread where the engine shares it"),
            viewApi: remains(['viewRendering'], "what it renders, and every `set()`, is applied in the view, on the host page's thread where the engine shares it"),
        },
    },
} as const satisfies { readonly [Row in InheritedContextId]: Column };

// Each name's surface, and each surface's side.
const SURFACE_OF: ReadonlyMap<string, SurfaceId> = (() => {
    const map = new Map<string, SurfaceId>();
    for (const id of Object.keys(SURFACES) as SurfaceId[]) {
        for (const name of SURFACES[id].names) map.set(name, id);
    }
    return map;
})();

/** The surface of `name`, or undefined when no surface lists it. */
export const surfaceOf = (name: string): SurfaceId | undefined => SURFACE_OF.get(name);

/**
 * What `name` is to `row`: the column's cell for the name, else for its surface, else for its side, else `none` for the
 * column's `rest`. Undefined when the name has no surface.
 */
export function reachCell(name: string, row: InheritedContextId): Cell | undefined {
    const surface = surfaceOf(name);
    if (!surface) return undefined;
    const column: Column = SEALED_REACH[row];
    const side = SURFACES[surface].side;
    return column.cells[name] ?? column.cells[surface] ?? column.cells[side] ?? none(column.rest);
}
