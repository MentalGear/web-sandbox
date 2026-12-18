/**
 * The host page's context, as data (S74, class A): every piece of it that a document of the sandbox can inherit, and for
 * each one how the library neutralises it or that it documents it. A sandbox document of strict, cooperative and worker
 * mode is a `srcdoc` frame, so it starts with a copy of its parent's policy container (CSP list, Trusted Types requirement,
 * embedder policy, referrer policy),
 * the base URL, the cookie jar's site, the Service Worker's scope and the browser's shared UI surfaces; an engine may
 * answer a realm of the sandbox from its per-origin records of the host page (permission grants, BD5:ISO-1); the
 * library's host code runs in the host page's realm. Sealed mode's view is the served file (design 03), a document of its
 * own URL: it inherits none of the host page's policy container, and the sealed column of each policy row says what takes
 * its place. A finding that the sandbox "inherited X" is a missing row of this table, so the fix adds the row
 * (CONTRIBUTING.md, "Fixing a finding").
 *
 * Values first: this table is the one list. `test/unit/inherited-context.test.ts` fails on a row that names no test
 * file that exists, and a row of the environment check (environment-check.ts) that no row points to. docs/THREAT-MODEL.md
 * renders it (the generated region `inherited-context`, tools/docgen/extractors/inherited-context.ts).
 *
 * Internal: not exported from the package.
 */
import { COOKIE_ENGINE_FACTS, COOKIE_ENGINES } from './cookie-facts';
import type { EnvironmentCheckId } from './environment-check';

/** The engines the e2e suite runs on. */
export const CONTEXT_ENGINES = ['chromium', 'firefox', 'webkit'] as const;
export type ContextEngine = (typeof CONTEXT_ENGINES)[number];

/**
 * How a row's channel is neutralised; a row can have several.
 *  - `check`: the bootstrap's environment check refuses a document that does not read as built (environment-check.ts);
 *  - `construct`: the library's own construction leaves nothing to inherit or nothing to use;
 *  - `credentialless`: the wrapper iframe carries the `credentialless` attribute;
 *  - `refuse`: the configuration drops it, with a warning (strict mode);
 *  - `warn`: the configuration or the build warns;
 *  - `reason`: the build ends with a termination reason that names the host page's policy;
 *  - `documented`: a residual, stated with its bound in docs/THREAT-MODEL.md.
 */
export const NEUTRALISATIONS = ['check', 'construct', 'credentialless', 'refuse', 'warn', 'reason', 'documented'] as const;
export type Neutralisation = (typeof NEUTRALISATIONS)[number];

/**
 * What a row is in sealed mode, strict mode with no network (docs/research/24_sealed_mode): its sandbox documents are
 * strict mode's, so it still inherits the row (`remains`), inherits less of it (`reduced`), or the row cannot apply
 * (`not-applicable`) because sealed mode makes no request (`no-network`) or has no guest document (`no-guest-document`).
 */
export type SealedStanding =
    | { readonly standing: 'remains'; readonly note?: string }
    | { readonly standing: 'reduced'; readonly note: string }
    | { readonly standing: 'not-applicable'; readonly because: 'no-network' | 'no-guest-document'; readonly note: string };

/**
 * What of a row remains in sealed mode, stated with its bound, and the tests that pin it. A `remains` cell of SEALED_REACH
 * (sealed-reach.ts) names one of its row's residuals, so whatever a sealed guest still reaches of the host page's context
 * is one of these.
 */
export interface Residual {
    readonly what: string;
    readonly tests: readonly string[];
}

export interface InheritedContextRow {
    /** What is inherited (the host page's state and the channel it reaches the sandbox by). */
    readonly channel: string;
    /** The documents and realms that inherit it, by mode. */
    readonly inheritedBy: string;
    /** What the library does about it, or why it only documents it. */
    readonly how: string;
    /** How it is neutralised (see {@link NEUTRALISATIONS}). */
    readonly by: readonly Neutralisation[];
    /** The engines where it matters; a channel every engine passes on lists all three. */
    readonly engines: readonly ContextEngine[];
    /** The rows of the environment check (environment-check.ts) that cover it. */
    readonly environmentChecks?: readonly EnvironmentCheckId[];
    /** Test files (repository-relative) that keep it closed: a unit test or an e2e spec. */
    readonly tests: readonly string[];
    /** What it is in sealed mode (see {@link SealedStanding}); every row says. */
    readonly sealed: SealedStanding;
    /** What remains of it in sealed mode, by id (see {@link Residual}). */
    readonly residuals?: Readonly<Record<string, Residual>>;
}

const ALL = CONTEXT_ENGINES;

// the engines whose cookie facts say they honour the wrapper's `credentialless` attribute (cookie-facts.ts)
const credentiallessEngines = COOKIE_ENGINES.filter(engine => COOKIE_ENGINE_FACTS[engine].credentialless);
const CREDENTIALLESS_ENGINES = credentiallessEngines.map(engine => COOKIE_ENGINE_FACTS[engine].name).join(', ');

export const INHERITED_CONTEXT = {
    cspScript: {
        channel: "The host page's CSP `script-src` (`script-src-elem`): a copy is the srcdoc frames' policy, and narrows the library's",
        inheritedBy: 'every mode: the wrapper, the view, the bridge frame and the guest document',
        how: "The embedder allows the bootstrap's hash (`viewScriptHash()`), or `'unsafe-inline'` for cooperative and worker mode; a startup script the policy refuses ends the build with the reason that names the host page's policy",
        by: ['reason', 'documented'],
        engines: ALL,
        tests: ['test/e2e/host-policy.spec.ts', 'test/unit/host-page-policy.test.ts', 'test/e2e/directive-matrix.spec.ts'],
        sealed: { standing: 'remains', note: "the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row); the file's own policy admits the view's bootstrap by its hash" },
    },
    cspWorker: {
        channel: "The host page's CSP `worker-src` (and `script-src`, `child-src`, `default-src` as its fallbacks)",
        inheritedBy: "strict and worker mode: the guest's `blob:` worker",
        how: 'A worker the policy refuses ends the build with the worker reason, never "the guest entry failed to start"',
        by: ['reason', 'documented'],
        engines: ALL,
        tests: ['test/e2e/host-policy.spec.ts', 'test/e2e/directive-matrix.spec.ts'],
        sealed: { standing: 'remains', note: "the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row)" },
    },
    cspStyle: {
        channel: "The host page's CSP `style-src` (and its fallbacks)",
        inheritedBy: "every mode: the wrapper's style and the strict view's animation stylesheet; cooperative mode's guest styles",
        how: "The wrapper style and the view's own stylesheet have documented hashes; a policy that refuses them leaves the frame 150 px high (or drops the guest stylesheets) and the element warns once, naming the hash. Strict and sealed mode's view applies the guest's styles through the CSSOM, which no `style-src` checks (the `cspReporting` row), so the page needs nothing in `style-src` for them; cooperative mode's guest document holds its styles as written, and the page's `style-src` checks them (documented)",
        by: ['construct', 'warn', 'documented'],
        engines: ALL,
        tests: ['test/e2e/host-policy.spec.ts', 'test/unit/host-page-policy.test.ts', 'test/e2e/directive-matrix.spec.ts', 'test/e2e/sealed-host-policy.spec.ts', 'test/unit/inline-styles.test.ts', 'test/e2e/sealed-reach.spec.ts'],
        sealed: { standing: 'remains', note: "the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row); the file sizes the view with a stylesheet of its own, by its hash" },
    },
    cspBaseUri: {
        channel: "The host page's CSP `base-uri`, and with it the document's base URL (a refused `<base>` leaves the host page's URL)",
        inheritedBy: 'every mode: the wrapper, and the frames nested in it',
        how: "Every bootstrap's first statement reads `document.baseURI` and stays inert unless it is `about:blank`; the element ends the sandbox with the row's reason (environment-check.ts). The bridge frame's policy carries `base-uri about:`",
        by: ['check', 'reason'],
        engines: ALL,
        environmentChecks: ['base'],
        tests: ['test/e2e/environment-check.spec.ts', 'test/unit/environment-check.test.ts', 'test/unit/environment-gate.test.ts', 'test/e2e/directive-matrix.spec.ts'],
        sealed: { standing: 'remains', note: "the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row); the file sets its own `<base href=\"about:blank\">` before its policy, and the check stays: an enforced `base-uri` header on the file refuses that `<base>` and ends the build with `environmentBase`, a text that names the host page's policy while the cause is the header (BD12:OPEN-3; docs/API.md, \"The policy check\"); defence in depth: the view's policy admits no network source, so a wrong base can load nothing" },
    },
    cspFetch: {
        channel: "The host page's CSP fetch directives (`img-src`, `connect-src`, `font-src`, `media-src`, `default-src`, `frame-src`): a copy narrows `origins`, in some engines and not in others (connect-facts.ts)",
        inheritedBy: 'every mode',
        how: "`connect-src` (else `default-src`) is neutralised by the library, uniformly, from the page's policy as the embedder gives it (`hostContentSecurityPolicy`) and from nothing else: every origin of `origins.connect` and `fetchBridge.allow` that the given policy refuses is dropped, with a warning, before the guest's and the bridge's policies are written, on every engine; without the option both lists are dropped, with one warning that says what to pass, so the library never guesses the page's policy (host-connect.ts, hostReach); `false` says the page sends none, and keeps the lists, and a policy the page does send is then applied by the browser alone, per engine (connect-facts.ts); a `wss://` entry is kept only beside its `https://` twin. The guest's `fetch()`, `XMLHttpRequest` and `WebSocket` then admit exactly the sources of the guest policy's `connect-src` (the bootstrap's request gate, S74), refuse anything else before the browser sees it, the same way on every engine, and report it as a `violation` of the library's own, so a refusal is reported on an engine that raises no report in a worker (WebKit); the browser's policy stays underneath, and a redirect it refuses is reported per engine. No policy of the library carries `upgrade-insecure-requests` (the engines disagree on what it does to the http: form of a listed https: origin, and one sent it in cleartext), so every engine refuses that form; a host page that sends the directive itself is inherited and is the embedder's choice. A policy text the parser does not understand admits nothing. The other fetch directives narrow in the browser, where the engine applies the inherited list, and are documented under `origins` and in the host-page policy section; a policy list only narrows (CSP3 intersects the lists), so the sandbox's own policy is never weakened",
        by: ['refuse', 'documented'],
        engines: ALL,
        tests: ['test/unit/host-connect.test.ts', 'test/unit/host-policy-source.test.ts', 'test/unit/host.test.ts', 'test/unit/connect-facts.test.ts', 'test/e2e/connect-uniform.spec.ts', 'test/e2e/no-plaintext.spec.ts', 'test/unit/host-page-policy.test.ts', 'test/unit/policy-guarantees.test.ts', 'test/unit/request-gate.test.ts', 'test/e2e/request-gate.spec.ts', 'test/unit/sealed-build.test.ts', 'test/e2e/directive-matrix.spec.ts', 'test/e2e/sealed-no-network.spec.ts', 'test/e2e/sealed-reach.spec.ts', 'test/e2e/served-file-check.spec.ts'],
        sealed: { standing: 'reduced', note: "no origin is narrowed and no `connect-src` is read: the view's policy has no network source, the worker has no `fetch`, `XMLHttpRequest` or `WebSocket`, and the view keeps no URL of the guest's but a registered file's it minted (keepsUrl, BD7:ISO-1), whatever its scheme. The served view does not inherit the host page's fetch directives; what is left is a policy on the file's own response that refuses `blob:`, which the policy check sees and ends the build for (the `fileHeaders` row). The element's check of the served file (document-check.ts; design 03) is a request of the host page's own, under its `connect-src`: one that does not admit `documentUrl` refuses it, with a violation on the page (and a report to its endpoint, naming `documentUrl`) at each build that asks, and there is no check; the build goes on" },
        residuals: {
            blobLoads: {
                what: "a registered file's load in the view (a `blob:` URL the view minted) is checked against the `img-src`, `font-src`, `media-src` or `style-src` of a policy on the served file's own response (the host page's no longer reaches the view: test/e2e/sealed-reach.spec.ts shows that channel gone): one that does not admit `blob:` refuses it, and the element reports it as a `violation`; the guest learns only that its file did not show",
                tests: ['test/e2e/sealed-reach.spec.ts'],
            },
        },
    },
    cspPolicyText: {
        channel: "The host page's CSP list as text (its nonces and hashes, its report endpoint with any key in the URL, its `connect-src` origins, its Trusted Types names): every policy of the inherited list that refuses an action reports it with its text, to the realm (a `securitypolicyviolation` event's `originalPolicy`) and in the engine's error message (Chromium's `EvalError` quotes the refusing directive)",
        inheritedBy: "every mode: the wrapper, the view and the guest's `blob:` worker, which copies the view's list; cooperative mode's guest document",
        how: "No guest code of strict and sealed mode reaches a refusing check of the inherited list: before the entry runs, the prelude puts the library's own `EvalError` in place of every code-from-string sink of the worker, which never calls the platform (CODE_FROM_STRING_SINKS, code-from-strings.ts), and the worker has no other compiler (ABSENT_COMPILERS); the build refuses an entry that calls `import()` with its reason (entry-imports.ts); strict mode's request gate refuses every request before the platform, sealed mode's worker has no `fetch`, `XMLHttpRequest` or `WebSocket` to make one (SEALED_WORKER_GLOBALS), and every other request maker is off both allowlists (sealed-makers.ts). Sealed mode refuses `scriptUnsafe` with its reason. Whatever still raises a violation in the worker is relayed and then stopped by the bootstrap's first capture listener, and every field of `SecurityPolicyViolationEvent.prototype` reads blank to guest code (VIOLATION_EVENT_FIELDS). Strict mode with `scriptUnsafe`, and worker mode, whose guest code runs only through `execute()`, hand strings to the platform: the host page's policy checks them, and Chromium's error text quotes the refusing directive (documented). Cooperative mode's guest document reads its own violations (documented)",
        by: ['construct', 'refuse', 'reason', 'documented'],
        engines: ['chromium', 'firefox'],
        tests: ['test/e2e/sealed-host-policy.spec.ts', 'test/unit/code-from-strings.test.ts', 'test/unit/entry-imports.test.ts', 'src/lib/in-sandbox-script.test.ts', 'test/unit/sealed-mode.test.ts', 'test/unit/egress.test.ts'],
        sealed: { standing: 'remains', note: "the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row); the worker reaches no refusing check of a policy, by construction, and reads no field of a violation; the view runs no guest code" },
    },
    cspReporting: {
        channel: "The host page's CSP reporting endpoints (`report-uri`, `report-to`): every refusing check of the inherited list makes the browser POST a report to the page's endpoint, with fields of the refused action (the blocked URL with its path and query, a sample of a script or a style with `'report-sample'`, and Chromium's Trusted Types sample without it)",
        inheritedBy: "every mode: the view and the guest's worker; cooperative mode's guest document",
        how: "The worker of strict and sealed mode reaches no refusing check (the `cspPolicyText` row), so it makes the browser send no report: no `import()` (the build refuses the entry), no string run as code, no request (sealed mode's worker has no request maker; strict mode's request gate refuses before the platform). The view runs no guest code, and keeps no URL the guest wrote but a registered file's it minted, before the browser sees it, in markup, in CSS (a style attribute, a `<style>`, `text()`, `set({ css })`) and in a registered stylesheet: one rule, an allowlist (keepsUrl, css-references.ts; BD7:ISO-1), so no report names a URL of the guest's, whatever its scheme (a rule that named bad schemes would keep every other one, and the page's endpoint would receive each refusal with its scheme whole). The view applies the guest's styles through the CSSOM, which no `style-src` checks on any engine: a style attribute as the element's declaration, a `<style>` as a constructed stylesheet it adopts, and its parser is given markup that holds neither, since Chromium and WebKit check a style attribute as they parse it (style-markup.ts, sanitizeRender; docs/research/25_cssom_styles). The element's own code, in the host page's realm, hands nothing of a strict or sealed build's guest content to a parser, a loader or a markup sink there, whose policy is the page's: every function of it that receives guest content is a row of HOST_PASSES (host-passes.ts; BD7:LIM-1). What the view still has checked against the host page's policy is the library's own loads of registered files (`blob:`, under the page's `img-src`, `font-src`, `media-src` and `style-src`): a page whose policy refuses them gets a report for each refusal, which names only `blob` as blocked (documented, with what the embedder does: admit `blob:`, docs/API.md#host-page-policy, or serve the embedding page without reporting). Strict mode with `scriptUnsafe`, worker mode and cooperative mode report what their guest code makes the platform refuse (documented)",
        by: ['construct', 'refuse', 'reason', 'documented'],
        engines: ['chromium', 'firefox'],
        tests: ['test/e2e/sealed-host-policy.spec.ts', 'test/e2e/sealed-no-network.spec.ts', 'test/unit/entry-imports.test.ts', 'test/unit/code-from-strings.test.ts', 'test/unit/inline-styles.test.ts', 'test/e2e/sealed-reach.spec.ts', 'test/e2e/view-urls.spec.ts', 'test/unit/url-keep-rule.test.ts', 'test/unit/host-passes.test.ts', 'test/e2e/host-realm-passes.spec.ts'],
        sealed: { standing: 'reduced', note: "the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row): no report from the worker, none of a guest style, and none of a URL the guest wrote; the view's `blob:` loads of registered files remain, under a policy on the file's response that refuses `blob:` and names an endpoint, each report naming only `blob`" },
        residuals: {
            blobLoads: {
                what: "each refusal of a registered file's load in the view, under a policy on the served file's response, is reported to that policy's endpoint, naming `blob` as blocked; how many there are, and when, is the guest's choice",
                tests: ['test/e2e/sealed-reach.spec.ts', 'test/e2e/view-urls.spec.ts'],
            },
        },
    },
    trustedTypesRequirement: {
        channel: "The host page's `require-trusted-types-for 'script'` and its `trusted-types` names",
        inheritedBy: 'every mode; in cooperative mode the guest inherits the requirement',
        how: "The library writes every document and worker source through its own policy `web-sandbox` from the first write, never a string to a sink; a `trusted-types` list that does not name it ends the build with a reason that says so, and `execute()`'s string is not evaluated. A browser without Trusted Types (Firefox 146; Chromium 159, Firefox 159 and WebKit 27.2, measured 2026-11-14, all have it) cannot do either itself, so the library reads `require-trusted-types-for 'script'` and the `trusted-types` names from the policy text the embedder passes (`hostContentSecurityPolicy`) and refuses alike (host-trusted-types.ts); the library never asks the page for its policy, so without the option nothing is applied there",
        by: ['construct', 'reason', 'refuse'],
        engines: ALL,
        tests: ['test/e2e/host-policy.spec.ts', 'test/e2e/trusted-types-uniform.spec.ts', 'test/e2e/directive-matrix.spec.ts', 'test/unit/host-trusted-types.test.ts'],
        sealed: { standing: 'remains', note: "the served view inherits no Trusted Types requirement of the host page's, and the element writes no HTML for it, so `hostContentSecurityPolicy` is read for nothing in sealed mode; a requirement on the file's own response is the `fileHeaders` row" },
    },
    trustedTypesDefault: {
        channel: "The host page's Trusted Types default policy (host code that runs inside a library sink)",
        inheritedBy: 'the host realm: the library host code that writes a frame or a worker',
        how: "The library never writes a string to a sink where Trusted Types exist, so the default policy is never asked; a `trusted-types 'default'` the build cannot work around ends it with the Trusted Types reason (a browser without Trusted Types, from `hostContentSecurityPolicy`, as for the requirement)",
        by: ['construct', 'reason'],
        engines: ALL,
        tests: ['test/e2e/host-policy.spec.ts', 'test/e2e/trusted-types-uniform.spec.ts'],
        sealed: { standing: 'remains', note: "the element writes no string to a sink for sealed mode's view: it sets the frame's URL, so the host page's default policy is never asked" },
    },
    fileHeaders: {
        channel: "The response headers of sealed mode's served file: a `Content-Security-Policy` or `Content-Security-Policy-Report-Only` header on it (a site-wide one, the usual way to roll a policy out) applies to the file's document, and the view and its workers inherit it beside the file's `<meta>`; under one that names an endpoint, every refusal of the view's is reported there, with a URL or a sample of whatever the view loaded (design 03, \"The policies in force\"). Beside them, headers that name a report endpoint or a report-only policy of another kind (`Reporting-Endpoints`, `Report-To`, `NEL`, `Cross-Origin-Embedder-Policy-Report-Only`, `Permissions-Policy` and its report-only form, `Document-Policy-Report-Only`, `Integrity-Policy-Report-Only`) would carry the reports the guest raises, a deprecation report's line and column being numbers it chooses (BD13:EGRESS-1)",
        inheritedBy: "sealed mode: the served file, its view, the view's canary worker and the guest's worker (a `blob:` worker inherits the policies of the document that makes it)",
        how: "Two checks, and the renderer's rules behind them (I18). The check of the file names such a header, and `X-Frame-Options` and `frame-ancestors`, where the host page can read the answer, before anything is framed (document-check.ts). The view's policy check runs before the view announces itself (policy-check.ts, POLICY_CANARIES, one row per directive of POLICY_DIRECTIVES): per directive a load the `<meta>` admits and one it refuses, in both schemes on a reserved name, and every violation the view's document hears is read by its policy text and its disposition, whenever it comes: one that is not the file's own ends the build with `viewCsp` or `viewCspReportOnly`, before anything of the guest's is sent, or once it is ready. The guest's worker is made by the same view after the check, so it runs under the policies the canary worker ran under. What leaves the browser before the build ends are the canaries' own reports, library strings only, with no referrer (the frame's `no-referrer`). Behind the check, where it sees nothing (a header that names the canaries' reserved host, on Chromium and Firefox; any `form-action` header; one with `object-src`, `script-src-attr` or `style-src-attr` alone; on WebKit, one that refuses code from strings alone; `upgrade-insecure-requests`; a header `sandbox`), no load of the guest's exists for such a header to report: the view loads a font or media only from a `blob:` URL it minted (keepsUrl, the cut of CSS URLs), removes every nested browsing context and plugin (RENDER_REMOVED_ELEMENTS), drops every form target and cancels every `submit`, keeps no handler or `style` attribute, and compiles no string, since the file's own `<meta>` refuses it (POLICY_CANARIES' `unseen`). The report headers of other kinds are neither refused nor read: the sealed view and its worker are opaque-origin documents, for which no engine files a report under them (Chromium queues none, where a top-level page under the same header queues a deprecation report; Firefox and WebKit raise none), so no number of the guest's reaches the endpoint the file's header names; the engine ledger's `reporting-opaque-origin` records the fact, and test/e2e/served-file-reporting.spec.ts fails on an engine that begins to report",
        by: ['reason', 'construct', 'documented'],
        engines: ALL,
        tests: ['test/e2e/policy-check.spec.ts', 'test/unit/policy-check.test.ts', 'test/e2e/served-file-check.spec.ts', 'test/e2e/directive-matrix.spec.ts', 'test/e2e/served-file-reporting.spec.ts'],
        sealed: { standing: 'reduced', note: "the row is sealed mode's own: strict, cooperative and worker mode have no served file. A header the check sees ends the build, before anything of the guest's is sent or whenever its violation comes; one it cannot provoke is in force unseen where the check of the file cannot read the answer, and no load of the guest's exists for it to report" },
        residuals: {
            lateFinding: {
                what: "a header whose violation of a canary comes after the view announced itself (the order of two policies' events for one load is observed, not guaranteed: research 31, Q8) ends the build once it comes; until then the view shows the app, and the guest's loads of registered files under it are refused or reported naming only `blob`",
                tests: ['test/e2e/policy-check.spec.ts'],
            },
        },
    },
    coep: {
        channel: "The host page's Cross-Origin-Embedder-Policy and cross-origin isolation (`require-corp`, `credentialless`; COOP), and the served file's in sealed mode",
        inheritedBy: "every frame; strict and worker mode's guest worker is a `blob:` worker of a document that inherits the host page's policy, sealed mode's one of the served file, and cooperative mode's guest document starts `blob:` workers of its own",
        how: "No guest of strict, sealed or worker mode gets what isolation unlocks, memory shared with another agent and the fine timers built on it (environment-check.ts, the `isolated` row; BD12:REALM-1). The library checks the powers, not the flag alone: a host page that reads `crossOriginIsolated === true` or offers a `SharedArrayBuffer` constructor (`holdsIsolationPowers`), as the library's module found it when it was evaluated, is refused before any frame exists, in every mode and on every engine (host.ts, `_buildRefusal`), and a bootstrap that finds either in its own document stays inert as well, so a page that hid its own powers is refused where its frames have them. This covers an isolated top-level page (COOP and COEP together), Chromium's `Document-Isolation-Policy`, and the nested case whose flag says no: on WebKit a cross-site frame that sends COEP `require-corp` inside an isolated page reads `crossOriginIsolated` false yet has `SharedArrayBuffer` and the isolated clock, and so do its sandboxed frames (the engine ledger's `nested-isolation-flag`); Firefox's reads true, Chromium's has neither power and runs. A `SharedArrayBuffer` polyfill of the page's is refused too (fail closed). On WebKit a document's `Cross-Origin-Embedder-Policy: require-corp` alone makes its `blob:` workers read isolated and share memory, while the document and the host page read not isolated (the engine ledger's `worker-coep-isolation`). Strict, sealed and worker mode run the guest's code in its worker alone, one agent with no name that starts or posts to another and no `crossOriginIsolated` or `SharedArrayBuffer` (worker-globals.ts, ONE_AGENT_ABSENT), whose names that post or clone a value reach no agent that runs guest code (AGENT_MESSAGING); sealed mode has no `WebAssembly` either, so no shared memory at all, and with `scriptUnsafe` the library's port carries none: the measure refuses a `SharedArrayBuffer` and a `WebAssembly.Memory` by kind before anything is posted, whatever the engine's clone does (structured-size.ts, SNAPSHOT_REFUSED_KINDS; the engine ledger's `shared-memory-view-clone`). So they run under `require-corp` on every engine. With `scriptUnsafe` a guest can still learn on WebKit that the header is sent, by posting shared memory on a channel of its own: a fact of the deployment, not data. Cooperative mode's guest document starts workers of its own, which on WebKit under `require-corp` read isolated and share memory with one another, a fine clock for a Spectre-style read of the host page's process: a documented limit of cooperative mode (docs/API.md#warning-cooperative-shared-memory, README.md#cooperative-mode-limits). COEP alone does not isolate the page and is documented: strict mode builds under `require-corp` or `credentialless` on every engine, none refusing the view's `blob:` worker (the engine ledger's `coep-require-corp`, test/e2e/directive-matrix.spec.ts)",
        by: ['construct', 'check', 'reason', 'documented'],
        engines: ['chromium', 'firefox', 'webkit'],
        environmentChecks: ['isolated'],
        tests: ['test/e2e/host-policy.spec.ts', 'test/e2e/realistic-host.spec.ts', 'test/e2e/nested-isolation.spec.ts', 'test/e2e/directive-matrix.spec.ts', 'test/e2e/worker-isolation.spec.ts', 'test/unit/environment-check.test.ts', 'test/unit/environment-gate.test.ts', 'test/unit/snapshot-kinds.test.ts', 'src/lib/worker-globals.test.ts', 'test/unit/sealed-reach.test.ts', 'test/unit/bootstrap-builds.test.ts'],
        sealed: { standing: 'remains', note: "`crossOriginIsolated` and the presence of a `SharedArrayBuffer` constructor are the values of the host page's that sealed mode reads, only to refuse. A `require-corp` on the served file's response makes WebKit's worker read isolated: the guest has no `crossOriginIsolated` to read, no `WebAssembly` (workerGlobalsFor) or `SharedArrayBuffer` (ONE_AGENT_ABSENT) to make shared memory with, and no second agent. Under the host page's `require-corp` alone Firefox and WebKit refuse the frame of a served file whose response does not opt in (Firefox under `credentialless` too), and the build ends with `documentSilent`; Chromium frames it, the frame being credentialless (test/e2e/directive-matrix.spec.ts)" },
    },
    referrer: {
        channel: "The host page's URL as a referrer, and the engines' own referrer exceptions for same-site targets",
        inheritedBy: 'every mode: requests of the frames, the worker and rendered markup',
        how: "The frames are `no-referrer`, the wrapper carries a `no-referrer` meta and `<base href=\"about:blank\">`, and the strict renderer forces `referrerpolicy=\"no-referrer\"`; cooperative mode's residuals (a guest asking for `unsafe-url`) are documented",
        by: ['construct', 'documented'],
        engines: ALL,
        tests: ['test/e2e/host-url.spec.ts', 'test/e2e/sealed-no-network.spec.ts'],
        sealed: { standing: 'not-applicable', because: 'no-network', note: 'no request leaves; the `no-referrer` settings stay' },
    },
    ancestorOrigins: {
        channel: '`location.ancestorOrigins`: the host origin, shown to a document nested in the host page',
        inheritedBy: 'cooperative mode (strict mode has no guest document)',
        how: 'Documented as a cooperative limit; the host origin is not a secret',
        by: ['documented'],
        engines: ['chromium', 'webkit'],
        tests: ['test/e2e/host-url.spec.ts'],
        sealed: { standing: 'not-applicable', because: 'no-guest-document', note: 'cooperative mode only' },
    },
    documentOrigin: {
        channel: "The document's origin, URL and storage: the library's own text, which the host page's `script-src` admits, runs wherever it is copied",
        inheritedBy: 'every bootstrap that runs in a sandbox document (view, bridge frame, cooperative guest, worker mode\'s frame)',
        how: "Every bootstrap's first statement reads `self.origin` (`'null'`) and `location.href` (`about:srcdoc`) and stays inert on any other document: a sandbox frame without `allow-same-origin` has no host storage, cookies or DOM, and a copy in the host page does nothing",
        by: ['check', 'construct'],
        engines: ALL,
        environmentChecks: ['origin', 'url'],
        tests: ['test/e2e/environment-check.spec.ts', 'test/unit/environment-check.test.ts', 'test/unit/environment-gate.test.ts', 'test/e2e/security.spec.ts'],
        sealed: { standing: 'remains' },
    },
    cookies: {
        channel: "The host site's cookies: a request of a sandbox document is made for the host page's site, so a cookie the browser attaches by site (SameSite=None; on some engines Lax and Strict) rides on it; likewise the user's other ambient credentials for the origin, cached HTTP authentication and a TLS client certificate (AMBIENT_CREDENTIALS, not measured)",
        inheritedBy: "cooperative and worker mode: the guest's own requests to a listed origin that the library cannot strip: a WebSocket handshake, and in cooperative mode the loads of its markup and CSS, `sendBeacon()`, `EventSource`, `<a ping>` and the requests of a frame the guest creates (`COOKIE_CARRIERS`). No request of strict mode (`STRICT_COOKIE_CARRIERS`: none), and no `fetch` or `XMLHttpRequest` in any mode; the fetch bridge sends none",
        how: `The guest's \`fetch()\` and \`XMLHttpRequest\` never send credentials, on any engine: the request gate of strict, cooperative and worker mode makes every fetch with \`credentials: 'omit'\` and keeps \`withCredentials\` false (request-gate.ts, S74), and sealed mode's worker has neither name. Strict mode's view makes no load with credentials, on any engine, by construction: the renderer gives every \`img\`, \`video\`, \`audio\` and \`link\` it keeps \`crossorigin="anonymous"\` before the element is connected (a CORS request carries no cookie of any SameSite kind), and keeps no network URL where no attribute reaches (a \`poster\`, which Firefox loads without CORS; every URL of CSS, registered stylesheets included), reporting each one dropped and each load that fails (in-sandbox-view.ts, RENDER_CROSSORIGIN_ELEMENTS; docs/research/21_crossorigin_loads). Strict mode's worker opens no WebSocket: \`origins.connect\` keeps no \`wss://\` entry there, and the request gate refuses every \`WebSocket\` (origins.ts, request-gate.ts), and sealed mode's worker has none. In cooperative and worker mode a WebSocket handshake, and in cooperative mode a load of an element or of CSS and the other requests of COOKIE_CARRIERS, cannot be stripped. The wrapper iframe is \`credentialless\` in every mode: where the engine honours it (${CREDENTIALLESS_ENGINES}) it, and everything nested in it, has an empty cookie jar, so no request of the sandbox carries a cookie (its popups open without an opener). Elsewhere those requests would carry it, so an \`origins\` entry on the host page's site is dropped in every mode, with a warning (once per kind), where the host page's site is that of every origin an engine may decide it from: the page's origin as the element's realm has it (\`self.origin\`), its top-level URL's and every ancestor's (\`location.ancestorOrigins\`, else read up \`parent\`), with no probe, by a rule that never misses an origin the browser counts as on the site (host-site.ts: the page's host, or a host that shares its last two labels; an address, \`localhost\` or a single label only itself). Where one of those origins is opaque or cannot be read, the site is undecided, and every entry a request of COOKIE_CARRIERS can reach in the mode is dropped too, with a warning (BD4:ISO-1, BD4:ISO-3); to another site they carry that site's own cookies where the engine sends them (documented: a listed \`wss://\` server must check \`Origin\`). The fetch bridge (\`credentials: 'omit'\`) is the way to reach an API that knows the user. What each engine sends: cookie-facts.ts`,
        by: ['construct', 'credentialless', 'refuse', 'warn', 'documented'],
        engines: ALL,
        tests: ['test/e2e/cookies.spec.ts', 'test/e2e/request-gate.spec.ts', 'test/e2e/view-credentials.spec.ts', 'test/e2e/host-site.spec.ts', 'test/e2e/host-site-layouts.spec.ts', 'test/unit/view-credentials.test.ts', 'test/unit/cookie-facts.test.ts', 'test/unit/request-gate.test.ts', 'test/unit/host-site.test.ts', 'test/unit/host.test.ts', 'test/unit/config-schema.test.ts', 'test/unit/host-origin-wiring.test.ts', 'test/e2e/fetch-bridge.spec.ts', 'test/e2e/sealed-no-network.spec.ts'],
        sealed: { standing: 'not-applicable', because: 'no-network', note: "no request leaves, and the host page's site is never read; the wrapper stays `credentialless`" },
    },
    serviceWorker: {
        channel: "The host page's Service Worker (a cache-first one answers from the app's cache)",
        inheritedBy: "every frame and worker; the fetch bridge, which the library makes from the host page; sealed mode's check of its served file, a request of the host page's",
        how: "A sandboxed frame has an opaque origin, which no Service Worker controls; the fetch bridge runs in a frame of its own, so the host page's Service Worker and `fetch` wrappers never apply to it. The check of the served file (document-check.ts) is the host page's own request: a Service Worker whose scope holds `documentUrl` can answer it, and the check reads that answer, so one that answers with anything but the library's file ends the build with the reason that names it (a stale copy is another version's file); it never answers the frame's own navigation (documented)",
        by: ['construct', 'documented'],
        engines: ALL,
        tests: ['test/e2e/fetch-bridge-isolation.spec.ts', 'test/e2e/security.spec.ts', 'test/e2e/sealed-no-network.spec.ts', 'test/e2e/served-file-check.spec.ts'],
        sealed: { standing: 'not-applicable', because: 'no-network', note: "no request and no bridge frame of the sandbox's; the element's check of the served file is a request of the host page's own, which its Service Worker can answer: what it answers is what is checked" },
    },
    hostRealmGlobals: {
        channel: "The host realm's globals and prototypes that the library's host code uses (`fetch`, `console`, built-ins)",
        inheritedBy: "the library's host code (host.ts, the bridge's transport)",
        how: "The fetch bridge's requests are made by its own frame, not by the host page's `fetch`; host code reads guest data through captured intrinsics and never calls a function the guest could have replaced. The check of the served file (document-check.ts) requests `documentUrl` with the platform's `fetch` as the library's module found it when it was evaluated, with no credentials, no referrer and no header of its own but a navigation's `Accept` (a `documentUrl` on another origin is a CORS request, which carries the page's `Origin`, no path or query, to the file's host, the one fact of the page's the check adds to the frame's own request, which has no referrer; that host serves the app and is trusted with it: BD12:EGRESS-1): a wrapper the page installs afterwards never sees the request; one it installed before is the page's `fetch` to the library and adds what it adds (documented)",
        by: ['construct', 'documented'],
        engines: ALL,
        tests: ['test/e2e/fetch-bridge-isolation.spec.ts', 'test/unit/bootstrap-capture-and-measure.test.ts', 'test/unit/guest-realm-hardening.test.ts', 'test/e2e/served-file-check.spec.ts', 'test/unit/document-check.test.ts'],
        sealed: { standing: 'remains', note: "host code reads guest data through captured intrinsics; the bridge's half does not apply; the check of the served file carries nothing of the app's, and of the page's only its origin (`Origin`, to a `documentUrl` on another origin) and what a `fetch` wrapper installed before the library adds" },
    },
    permissionsPolicy: {
        channel: "The host page's Permissions-Policy and the frame's `allow` attribute, and the browser's autoplay rule, which decides from them and from the page's user activation whether a frame's media starts on its own",
        inheritedBy: 'every mode: the wrapper and the guest frame',
        how: "The `allow` attributes come from a closed list of capabilities the embedder names; nothing else is delegated, and a host Permissions-Policy only narrows. A feature whose default allowlist is `*` is allowed in every frame all the same: each one an engine lists is classified for a sealed guest (SEALED_REACH, the `permissionsPolicy` column's features), and the one its markup reaches, picture-in-picture, is turned off on every video the renderer keeps, with remote playback on every video and audio (`disablepictureinpicture`, `disableremoteplayback`: RENDER_FORCED_ATTRIBUTES; BD7:ISO-3). With `allowAutoplay: true` the guest's `autoplay` stays, and Firefox starts its audible media once the page has the user's activation (their click or key on the host page), which the guest reads back as layout (`:playing`): one bit, documented, not handled (OR-2026-12-18-autoplay-activation; the residual `autoplayActivation`, the ledger row `autoplay-activation`)",
        by: ['construct', 'documented'],
        engines: ALL,
        tests: ['test/e2e/capability-presets.spec.ts', 'test/unit/host.test.ts', 'test/e2e/view-permissions.spec.ts', 'test/unit/sealed-reach.test.ts', 'test/e2e/view-autoplay-activation.spec.ts'],
        sealed: { standing: 'remains', note: "no feature is delegated, as in strict mode; of the features allowed by default, the guest's media gets no picture-in-picture and no remote playback; with `allowAutoplay`, the guest reads on Firefox whether the user has acted on the host page (the residual `autoplayActivation`)" },
        residuals: {
            autoplayActivation: {
                what: "with `allowAutoplay: true` (off by default), the guest's audible `<video autoplay>` or `<audio autoplay>` starts on Firefox (159, measured) only once the page has the user's activation, their click or key on the host page, and the guest reads `:playing` back as layout and renders its media again to try anew: one bit, whether the user has acted on the host page yet, readable by polling once it changes. Chromium 159 never starts it (the frame has no `autoplay` delegated), and a rule on `:has(:playing)` did not lay out by a playing video there; Playwright's WebKit 27.2 enforces no autoplay rule and starts it at once, so Safari is not measured; muted media starts at once on every engine (the ledger row `autoplay-activation`). Reach: Firefox (about 2 to 3% of browsing) × embedders that set `allowAutoplay` (unmeasured) × every visitor of such a page. Amount: one bit per page view. Documented, not handled (OR-2026-12-18-autoplay-activation; BD15:EGRESS-1; docs/API.md#allowanimations-and-allowautoplay)",
                tests: ['test/e2e/view-autoplay-activation.spec.ts'],
            },
        },
    },
    permissionState: {
        channel: "The browser's per-origin state about the host page: the permissions the user granted its origin (geolocation, notifications, push; camera and microphone read `denied` once any is granted), which an engine may answer a realm of the sandbox from",
        inheritedBy: "strict, sealed and worker mode: the guest's `blob:` worker (WebKit answered `navigator.permissions.query()` there with the host origin's grants); cooperative mode: the guest document (Chromium and WebKit)",
        how: "The worker has no permission API: `navigator.permissions`, `Permissions` and `PermissionStatus` are off the allowlist, and so are `navigator.storage` and `StorageManager` (WORKER_GLOBALS, WORKER_NAVIGATOR_MEMBERS); no API a permission gates exists there. The prelude prunes the navigator's members on `WorkerNavigator.prototype`, reached through the interface, an own property of the global object no declaration hides, and does not start where the navigator is not of it (keepOnlyWorkerGlobals); before it, the scope check refuses an entry that escapes its scope to declare at the top level of the worker script, whose `var navigator` would have hidden the platform's navigator from that step (BD10:OPEN-1; assertEntryScoped). Every kept name that reads browser state keyed to an origin or the profile is classified with its measured answer, the same with and without the host origin's state (SEALED_REACH, the `permissionState` column, sealed-reach.ts). Cooperative mode's guest document is a sandboxed frame the library does not prune: there the grants are readable on Chromium and WebKit, a documented cooperative limit. A permission's state (granted, denied or prompt, with no data behind it) is a leak rated low by its nature, and still closed or documented (OR-2026-11-30-low-by-nature)",
        by: ['construct', 'documented'],
        engines: ['chromium', 'webkit'],
        tests: ['test/e2e/realistic-host.spec.ts', 'test/unit/sealed-reach.test.ts', 'test/e2e/worker-globals-and-termination.spec.ts', 'test/e2e/entry-scope-domain.spec.ts'],
        sealed: { standing: 'remains', note: 'closed by construction: the worker has no permission API (the allowlist prunes the navigator through its interface, after the scope check), and the view runs no guest code' },
    },
    secureContext: {
        channel: "Whether the host page is a secure context: a document is one when its top-level page's URL is potentially trustworthy (`https:`, or a loopback host), and a worker when its owner is, so `isSecureContext`, and every interface the platform offers only in a secure context, tell a realm of the sandbox which kind of URL the host page was served from",
        inheritedBy: "every frame and worker; worker mode's `blob:` worker and cooperative mode's guest document on Firefox and WebKit (Chromium counts the worker as not secure on every page); strict and sealed mode's worker has nothing that depends on it",
        how: "Strict and sealed mode's worker has nothing only a secure context has, and reads `isSecureContext` as false, on every engine and whatever the host page: the secure-context-only globals and navigator members are off its allowlists, and the prelude deletes the members of kept interfaces and pins `isSecureContext` (SECURE_CONTEXT_ONLY, removeSecureContextOnly, worker-globals.ts). That is the surface Chromium's worker has on every page, so the guest's API is the same on every engine and no host page changes it. The e2e suite compares the sealed worker of a host page served from a name that is not potentially trustworthy with one on a loopback host, every global and every member it leads to, on every engine, and fails on any difference. Worker mode's worker and cooperative mode's guest document follow the page's URL on Firefox and WebKit: one bit, which every visitor of the page sees in the address bar (documented)",
        by: ['construct', 'documented'],
        engines: ['firefox', 'webkit'],
        tests: ['test/e2e/sealed-reach.spec.ts', 'test/unit/sealed-reach.test.ts', 'src/lib/worker-globals.test.ts'],
        sealed: { standing: 'remains', note: 'closed by construction: the worker has nothing only a secure context has, and reads `isSecureContext` as false, on every engine' },
    },
    uiSurfaces: {
        channel: "The browser's shared UI surfaces: focus, the clipboard, history, top-level navigation, the host window as a `postMessage` target",
        inheritedBy: 'cooperative and worker mode (strict mode has no guest document)',
        how: 'No `allow-top-navigation*` flag; the guest cannot move the host page through history or name its frame. Focus, the clipboard after a user\'s click and messages to the host window are documented cooperative limits (S36, S44)',
        by: ['construct', 'documented'],
        engines: ALL,
        tests: ['test/e2e/guest-realm-hardening.spec.ts', 'test/e2e/strict.spec.ts'],
        sealed: { standing: 'not-applicable', because: 'no-guest-document', note: "cooperative and worker mode only; the view's focus rule (`set({ focus })`) stays, and `links`: the user's click on a link the view marked has the host page open a URL the embedder lists in a new tab, with no opener and no referrer (design 02, I6)" },
    },
    autofill: {
        channel: "The browser's autofill stores, which are the user's and not the host page's alone: the history of what the user typed into fields on any site (keyed by a field's name, or its id when it has none), saved addresses and payment cards, saved logins; and what a password manager's extension fills from script (docs/research/29_autofill)",
        inheritedBy: "strict and sealed mode's view, whose form controls the library renders and whose values it forwards to the guest's worker; cooperative mode's guest document, which reads its own fields",
        how: "Strict and sealed mode's view, in three layers. The view owns `name`: the renderer gives every control (RENDER_NAMED_CONTROLS) a name of the view's, one per distinct guest name, drawn per view, and every nameless control one of its own, so no history typed anywhere matches, and no id is the key; the view maps it back in what it forwards (`target.name`, a submit's fields), so the guest sees its own names (viewControlNames). `autocomplete` is the view's: off the guest's allowlist, and `autocomplete=\"off\"` on every `form`, `input`, `select` and `textarea` (RENDER_FORCED_ATTRIBUTES). And the view's value model: a control's value reaches the worker only as the user entered it into that control, in a trusted event of that control while the user is in it (the focused element their latest primary press, key, composition, context menu or drop of the view's own drag was on; a checkbox or radio by the trusted click on it); any other change (the fields Chromium fills besides the one chosen from, a value set by script, a fill with no event) is undone at every read the view forwards and wherever its event is seen, and that event is not forwarded, nor a key event that is no KeyboardEvent (Chromium's autofill raises its keydown and keyup as plain Events on every field it fills), so no event says which fields a fill reached (inSandboxView, notTheUsers). Whether a field of the user's saved data holds a value, one bit a field, is not a leak (OR-2026-11-29-autofill-presence): the guest's CSS may name the browser's states of a field (`:autofill`, `:placeholder-shown`) and `field-sizing`, as any other CSS, and read that bit back as layout (the residual `fieldPresence`); the values and their lengths do not reach it. Saved logins are not offered in an opaque-origin document at all (measured). Cooperative mode's guest document is the guest's own: what the browser fills there, its script reads (documented)",
        by: ['construct', 'documented'],
        engines: ['chromium', 'firefox'],
        tests: ['test/unit/view-autofill.test.ts', 'test/e2e/view-values.spec.ts', 'test/e2e/view-autofill-state.spec.ts', 'test/e2e/sealed-reach.spec.ts'],
        sealed: { standing: 'reduced', note: 'no store of the browser matches a control of the view, and no value or event reaches the guest from a field the user is not in; what is written into the field the user is in, while they are in it, is taken as theirs; which fields of the saved data hold a value, never a value or its length, is the guest\'s to style and read back, which is no leak (OR-2026-11-29-autofill-presence)' },
        residuals: {
            userField: {
                what: "a value written into the control the user is in (focused, and the one their latest primary press, key, composition, context menu or drop of the view's own drag was on), with a trusted `input` event, is taken as what the user entered there: one suggestion of the browser's they pick for that field (Chromium 159 and Firefox 159 fill the chosen field so), or text an extension inserts where the user is typing (`execCommand('insertText')`); never a value of a field they are not in",
                tests: ['test/e2e/view-values.spec.ts'],
            },
            fieldPresence: {
                what: "which fields of the user's saved address or card hold a value, one bit a field, and nothing of a value: the guest's CSS may lay a field out by the browser's state of it (`:autofill` and its aliases, on every field Chromium previews or fills; `:placeholder-shown`, false while a suggestion is previewed; `field-sizing: content`) and read the layout back (`rect`, scroll extents). Not a leak (OR-2026-11-29-autofill-presence). The values and their lengths do not reach the guest: the value model forwards no value of a field the user is not in (valueModel), and Chromium lays a field it previews or fills out at the fixed size, not by the suggestion's text (research 29, measured on Chromium 158.0.8127.36, 2026-11-29; no CI job has a seeded profile, so a new Chromium is measured again by hand)",
                tests: ['test/e2e/view-autofill-state.spec.ts', 'test/e2e/view-values.spec.ts'],
            },
        },
    },
    insertion: {
        channel: "The browser's stores a control can be filled from that are not the view's: Linux's PRIMARY selection (what the user last selected, on the host page or any other, pasted by a middle press), the clipboard, and the data of a drag the user started on the host page, another page or the desktop (BD10:EMBEDDER-1, BD10:EMBEDDER-2)",
        inheritedBy: "strict and sealed mode's view, whose form controls the library renders and whose values it forwards to the guest's worker; cooperative mode's guest document, which reads its own fields",
        how: "Strict and sealed mode's view admits an insertion into a control only by the user's own act in the view (VIEW_INSERTIONS): every `inputType` of a `beforeinput`, and the `paste`, `dragenter`, `dragover` and `drop` before one, has a kind, and each kind the acts that admit it (VIEW_INSERTION_KINDS: a key, a composition, a primary press, the context menu; a drop only of a drag the view's own document started). Any other is cancelled in capture, before the browser applies it (a drag's with no drop effect), and an `inputType` not on the list too; an `input` past a `beforeinput` the engine gave as not cancelable is held to the same list and undone by the value model (the `autofill` row). The acts are read from the buttons, not from which events an engine raises: a press of any other button admits nothing and makes no control the user's, and any button but the primary and the secondary one in the button state of a pointer or mouse event (VIEW_BUTTON_EVENTS: its `button` pressed or released, its `buttons` held) makes the latest act none, so the PRIMARY selection a middle press pastes on Chromium and Firefox on Linux never enters the view where the view hears the press, whatever other button was pressed or released around it (a chord, a rolled press); the controls of a guest's `<video controls>` or `<audio controls>` raise no press to the view, and a middle click there, with the guest re-rendering the player and refocusing its field, pastes it on Chromium, documented, not handled (OR-2026-12-18-media-primary-paste; the residual `mediaPrimaryPaste`); a drag from outside the view is refused, a file's and a link's included. What the user pastes by their own act in the view is theirs (the residual `userPaste`). Cooperative mode's guest document is the guest's own: what is pasted or dropped there, its script reads (documented). Data the user moves into the sandbox by their own gesture on it (a drop of their drag, as the operating system delivers it to any frame) is a leak rated low by its nature, and still closed or documented (OR-2026-11-30-low-by-nature)",
        by: ['construct', 'documented'],
        engines: ALL,
        tests: ['test/e2e/view-insertions.spec.ts', 'test/unit/view-insertions.test.ts', 'test/unit/view-autofill.test.ts', 'test/e2e/sealed-reach.spec.ts', 'test/e2e/view-media-primary-paste.spec.ts'],
        sealed: { standing: 'reduced', note: "no drag from outside the view enters a control of the view, and no PRIMARY selection but by a middle click on the guest's media player while the guest refocuses its field (Chromium on Linux, the residual `mediaPrimaryPaste`); what the user pastes into the field they are in by their own key, context menu or primary press (a touch's callout, the browser's Edit menu) is theirs" },
        residuals: {
            userPaste: {
                what: "what the user pastes into the control they are in by their own act in the view (a key such as Control+V or Shift+Insert, the context menu's Paste, or the browser's Edit menu and a touch's paste callout after a primary press) reaches the guest as typing does: the clipboard, or the kill buffer a yank inserts, is what the user chose to put there",
                tests: ['test/e2e/view-insertions.spec.ts', 'test/e2e/view-values.spec.ts'],
            },
            mediaPrimaryPaste: {
                what: "on Chromium on Linux (159, measured), the controls of a guest's `<video controls>` or `<audio controls>` raise no press or release to the view's document, so a middle press there leaves the view's latest act the user's earlier primary press in a field of the guest's; when the guest re-renders the pressed player and puts the focus back in that field (`set(id, { focus: true })`) between the user's middle press on the player and its release, no `auxclick` is raised either, and the release pastes Linux's PRIMARY selection (what the user last selected, on the host page or in any other application) into the field, whose `input` reaches the guest's worker. Firefox 159 and WebKit 27.2 paste nothing; each lever alone (the re-render, the refocus) and the same play on a `div` paste nothing on every engine (the ledger row `media-primary-paste`). Reach: Linux (about 4% of desktop browsing) × a Chromium-based browser (about two thirds) ≈ 2 to 3% of desktop visitors, × middle-click paste on (the default of GNOME and KDE; the share that turns it off is unmeasured) × a middle click the guest must lure onto its player while something worth taking is selected (unmeasured; an estimate: a small fraction). Amount: the whole primary selection, once per lured click. Documented, not handled (OR-2026-12-18-media-primary-paste; BD15:EMBEDDER-2, BD15:EMBEDDER-1; docs/API.md#warning-media-paste)",
                tests: ['test/e2e/view-media-primary-paste.spec.ts'],
            },
        },
    },
    undoHistory: {
        channel: "The browser's undo history: WebKit keeps one for the page, every frame's edits in it, so the user's own Undo or Redo key with the focus in the sandbox's document undoes or redoes the page's newest edit first, whichever field it is in: past their newer edits in the sandbox, what they typed into a field of the host page or of the page's other frames, same-origin or cross-origin, which hears trusted `beforeinput` and `input` (`historyUndo`, `historyRedo`) and changes its value. Chromium and Firefox keep the history within the frame (the ledger row `undo-history-scope`)",
        inheritedBy: "strict and sealed mode's view, whose documents WebKit gives the page's undo history; cooperative mode's guest document, whose fields share it",
        how: "By default documented, not handled (OR-2026-12-13-undo-history): the user's undo and redo in a guest's field are the browser's, as in any frame, so the user keeps keyboard undo there on every engine. With `allowUndo: false` (OR-2026-12-18-undo-opt-out) the view takes them out of its document by construction: it cancels the `keydown` of every undo and redo key (VIEW_UNDO_KEYS) wherever the focus is in the view, before the browser runs the command, and admits no insertion of the history kind (VIEW_UNDO_KINDS), so no key in the view reaches the page's history; the guest hears the key, with its modifiers, and undoes its own way (`sandboxView.set(id, { value })`). The guest cannot start it in strict and sealed mode: its code runs in a worker, which has no document and no edit command, and the view runs no edit command (no `execCommand`); only the user's act does, and it changes a field outside the view, nothing of which reaches the guest. Where the embedder keeps the browser's undo, on WebKit it keeps no unsaved typed input beside the element, or keeps it where it can restore it, or cancels `beforeinput` of the kinds `historyUndo` and `historyRedo` on its own fields while the element has the focus (which holds for its own document's fields only, and costs the history entry; docs/API.md#warning-undo-history). Cooperative mode's guest document runs the guest's script, which can run the command itself (documented)",
        by: ['construct', 'documented'],
        engines: ['webkit'],
        tests: ['test/e2e/view-undo-history.spec.ts', 'test/e2e/view-allow-undo.spec.ts', 'test/unit/view-allow-undo.test.ts', 'test/unit/view-insertions.test.ts'],
        sealed: { standing: 'remains', note: "by default the user's own undo and redo keys in the view walk WebKit's undo history of the page, newest edit first, into the host page's fields and the page's other frames; the guest cannot start it, and nothing of it reaches the guest (the residual `userUndo`). With `allowUndo: false` no key in the view reaches it; what raises no event the view can cancel remains (the residual `uncancellableUndo`)" },
        residuals: {
            userUndo: {
                what: "with `allowUndo` left out or true: on WebKit (27.2, Linux, measured), the user's own Undo (Control+Z) or Redo (Control+Shift+Z, Control+Y) key with the focus in the view, in a field of the guest's or on another of its elements, undoes or redoes the page's newest edit first, step by step, whichever field it is in: past their newer edits in the view, their typing in a field of the host page or of the page's other frames, same-origin or cross-origin (a `data:` frame measured), with trusted `beforeinput` and `input` (`historyUndo`, `historyRedo`) there; Chromium 159 and Firefox 159 keep the history within the frame. The guest cannot start it: its code has no document or edit command, and the view calls none. It does not count as a finding (OR-2026-12-13-undo-history). Safari on macOS and iOS (Command+Z, the Edit menu, iOS's undo gestures) is not measured. The host page's cancel of `beforeinput` of the two kinds on its own fields while the element has the focus (`sandbox.getRootNode().activeElement === sandbox`, which holds in a shadow root too) keeps them, on every engine (measured), but not the page's other frames' fields, and on WebKit the cancelled undo still takes its entry: the user's own Undo in that field then does nothing. `allowUndo: false` closes it for every key the view can cancel (OR-2026-12-18-undo-opt-out)",
                tests: ['test/e2e/view-undo-history.spec.ts', 'test/e2e/view-allow-undo.spec.ts'],
            },
            uncancellableUndo: {
                what: "with `allowUndo: false`: what raises no event the view can cancel before the command runs stays the browser's, and on WebKit walks the page's history as `userUndo` does: an Undo or Redo chosen from the browser's Edit menu or a field's context menu (a host page's field hears the `beforeinput`, not the view), a touch device's undo gesture (iOS's shake or three-finger swipe), and a key binding of the platform's not in VIEW_UNDO_KEYS (a desktop's key theme). Not measured: Playwright drives no menu or gesture. The keys of VIEW_UNDO_KEYS are cancelled on every engine (measured)",
                tests: ['test/e2e/view-allow-undo.spec.ts', 'test/unit/view-allow-undo.test.ts'],
            },
        },
    },
    scrollPosition: {
        channel: "The host page's scroll position: a framed document that focuses an element has the browser scroll it into view through every scrolling ancestor, across frames, the host page's viewport included. A guest whose box is partly outside the window could so move the host page under the user's resting pointer, and their next click would land on a control of the host page (BD11:EMBEDDER-1): by the guest's `set({ focus })`, by a label's activation on the user's click, and by the browser's interactive validation of a submitted form; and with a pointer act of the user's alone, no key (BD13:EMBEDDER-1), by the browser's own focus of a press and the focus a control's default action gives again (Chromium: a select, a list box, a search field's clear button, a number field's spin button, a date or time input's field, a customizable select's picker; WebKit: the clear button), and by a drop into a field (Firefox), each after a guest's `:focus`, `:focus-within`, `:has(:focus)` or `:active` rule moved the control, or of a control taller than the window. The user's own key in a focused field has the browser reveal its caret the same way, wherever in its box the guest placed the field and the caret (BD12:EMBEDDER-1, BD12:EMBEDDER-3)",
        inheritedBy: "strict and sealed mode's view, where the guest asks for a focus and the browser focuses on its own; cooperative and worker mode's guest document, whose script focuses and scrolls its own elements",
        how: "Strict and sealed mode's view moves focus only through its one focus function (focusWithoutScroll): the platform's `focus()` of the element's namespace with `preventScroll`; the bootstrap calls no `scrollIntoView`, `reportValidity` or other focus (test/unit/view-focus-scroll.test.ts). `set({ focus })` and a label's activation go through it, then through the view's own reveal (focusInView), which assigns the scroll offsets of the target's scrolling ancestors in the view and of the view's own scrolling element, the least movement that shows it; an assignment to a scroll offset never scrolls an ancestor frame. A label's activation is the view's: the user's trusted click on a `<label>` is cancelled in capture, and the view focuses the control and clicks it, the guest hearing the same events. The user's press is the view's to focus too (focusUnder): on a trusted `mousedown`, in capture, before the browser's default action, the view focuses the element the browser would focus (the nearest one up from the target that takes the focus; for anything inside a select, the select) through the same function, so the browser's own focus of the press, and the focus a control's default action gives again, find it focused and neither focus nor scroll, whatever the guest's CSS moves on focus or press and however tall the control. What no focus of the view can keep from scrolling, the view never focuses itself: Chromium focuses a `date`, `month`, `week`, `time` or `datetime-local` input's field with a scroll whatever `preventScroll` says (VIEW_UNPREVENTABLE_FOCUS_TYPES; the ledger row `temporal-input-focus-scroll`), so the guest's `set({ focus })` of one is refused on every engine (`VIEW_FOCUS_SCROLLS`), and a label's activation clicks one without focusing it. Every form the renderer keeps has `novalidate` (RENDER_FORCED_ATTRIBUTES), so the browser's validation, which focuses an invalid control, never runs; the guest still gets its `submit`. test/e2e/view-focus-scroll.spec.ts holds every element and input type the renderer keeps, under each of those levers, to each pointer act (a click, a double click, a held press, the context menu, a drop of the guest's own text) and to the guest's `set({ focus })` on all three engines, cell by cell. So with no act of the user's nothing scrolls the host page. Two kinds of the user's acts scroll it, and the library does not handle them: their own keys, as in any frame (the residual `userKeys`), and an act on a guest's control that the engine reveals whatever the view asks (the residual `unpreventableReveal`); both are stated limits. A target in the view's scrolled document is revealed within the element's box; one outside it (a field the guest makes `position: fixed` outside the frame's viewport, a customizable select's picker in the top layer) by its own offset, with no bound the library sets but the host page's own scroll range (OR-2026-12-12-fixed-picker, S111). Cooperative mode's guest document is the guest's own: its script's `focus()` and `scrollIntoView()` scroll the host page as any frame's do (documented)",
        by: ['construct', 'documented'],
        engines: ALL,
        tests: ['test/e2e/view-focus-scroll.spec.ts', 'test/unit/view-focus-scroll.test.ts', 'test/e2e/sealed-reach.spec.ts'],
        sealed: { standing: 'reduced', note: "with no act of the user's, nothing scrolls the host page: every focus in the view, the guest's, a label's and the one the browser gives a press, goes through the view's focus function, with `preventScroll`, before any default action of the browser's could focus with a scroll; the view focuses no input whose focus an engine scrolls whatever it asks. The user's acts scroll it: their own keys as in any frame (their Tab reveals the control it lands on, their key in a focused field the field's caret; the residual `userKeys`), and their press on a date or time input or on a customizable select that opens its picker on Chromium, or their drop of the guest's own text into a field on Firefox, by a reveal of the engine's own (the residual `unpreventableReveal`). The guest places what is revealed, so it chooses the amount: within the element's box for a target in the view's scrolled document, and as far as the host page scrolls for a fixed-position field or a picker (OR-2026-12-12-fixed-picker, S111); the library handles neither" },
        residuals: {
            userKeys: {
                what: "the user's own keys move the host page as in any frame, a stated limit the library does not handle (OR-2026-12-06-keys for a key in a field, OR-2026-12-05-focus-navigation for Tab and the keys that move focus; BD12:EMBEDDER-1, BD12:EMBEDDER-3). Tab, Shift+Tab or a radio's arrow keys reveal the control they land on, and a key, an edit or a composition in a focused field reveals its caret, through every scrolling ancestor, the host page included. The guest chooses where in its box the field and the caret are (the view's API, such as `set({ css })` or `render()`; a `:focus` rule of its CSS; a rule that moves the caret inside an unmoved field, such as `padding-top`), so it chooses the amount. For a field in the view's scrolled document the bound is the element's own box: the reveal brings a point of it into the window, at the nearest edge on Chromium and Firefox and centred on WebKit. A field the guest makes `position: fixed` outside the frame's viewport is not in that document, and Firefox and WebKit reveal it at the user's Tab or key by its own offset (about 2310 to 2660 px for a field at `top: 3000px` in a 1400 px element; the ledger row `fixed-target-reveal`): past the element's box, with no bound the library sets but the host page's own scroll range (OR-2026-12-12-fixed-picker, S111). The user's act starts it; the guest's own acts scroll nothing. A caret's place inside a native text control cannot be read, so no check of a key against the field's box would close it. The embedder confirms a control with consequences in a `<dialog>` opened with `showModal()`, which makes the element inert, and does not place it beside the element (docs/API.md#warning-keys-scroll, whose measures are those of docs/API.md#warning-acts-scroll). Not measured: a phone's on-screen keyboard, which can scroll the page to keep the focused field above it, and focus moved by assistive technology",
                tests: ['test/e2e/view-focus-scroll.spec.ts'],
            },
            unpreventableReveal: {
                what: "the user's act on a guest's control that the engine reveals with a scroll no call of the view can prevent moves the host page, a stated limit the library does not handle (OR-2026-12-12-unpreventable-reveal; BD13:EMBEDDER-1), as the user's keys do. Measured on Chromium 159, Firefox 159 and WebKit 27.2 over every element and input type the renderer keeps, each lever and each pointer act: on Chromium a press (a click, a double click, a held press, the context menu) on a `date`, `month`, `week`, `time` or `datetime-local` input focuses one of its fields with a scroll whatever `preventScroll` says (the ledger row `temporal-input-focus-scroll`), once a `:focus`, `:focus-within`, `:has(:focus)` or `:active` rule of the guest's moved the input; on Firefox the user's drop of a drag of the guest's own text into a text field focuses the field and reveals the caret of its insertion (the ledger row `drop-caret-reveal`), once a `:focus`, `:focus-within` or `:has(:focus)` rule moved it. and on Chromium the user's click, double click or held press on a customizable select (`appearance: base-select` on the select and its `::picker(select)`) opens its picker in the top layer and focuses its selected option with a scroll by the picker's own offset (the ledger row `picker-option-reveal`). No other cell scrolls the host page. The guest places the control, so it chooses the amount. For a control in the view's scrolled document the reveal brings a point of the element's box into the window (1010 px with a rule that moves the control 1290 px in a 1400 px element, 1020 px with an `:active` one, on both engines). A picker, in the top layer, and a field the guest makes `position: fixed` outside the frame's viewport, which Firefox's drop reveals (the ledger row `fixed-target-reveal`), are outside that document: the engine reveals them by their own offset, past the element's box, with no bound the library sets but the host page's own scroll range (a picker fixed at `top: N` moves it N − 251 px on Chromium, 5749 px at 6000; OR-2026-12-12-fixed-picker, S111). The user's act starts it; the guest's own acts scroll nothing. The guest's own focus of such an input is no act of the user's, and the view refuses it (unpreventableFocusRefusal). The embedder's measures are those of `userKeys` (docs/API.md#warning-acts-scroll)",
                tests: ['test/e2e/view-focus-scroll.spec.ts'],
            },
        },
    },
    eventDispatch: {
        channel: 'Events the browser dispatches synchronously into the host page when a frame is removed (focus, blur, pagehide)',
        inheritedBy: "the host page's listeners, during the element's teardown",
        how: "The teardown detaches the old environment before it releases anything, so a listener that calls `reset()` or `terminate()` re-enters a consistent element",
        by: ['construct'],
        engines: ALL,
        tests: ['test/e2e/teardown-reentry.spec.ts', 'test/unit/teardown-reentry.test.ts', 'test/e2e/realistic-host.spec.ts'],
        sealed: { standing: 'remains' },
    },
    hostWindow: {
        channel: "The host window as the sandbox's frame sees it: which part of the frame's own box lies inside the window or near it, which the browser tells every frame (an `IntersectionObserver`, the rendering of what is off-screen). An image with `loading=\"lazy\"` loads, and an element with `content-visibility: auto` is laid out, when the host page scrolls near it, and the guest reads the change back as layout (BD12:EMBEDDER-2, BD12:EMBEDDER-4)",
        inheritedBy: "strict and sealed mode's view, whose markup and CSS the guest writes and whose layout it reads back (`rect`, the scroll extents of a scroller of its own); cooperative mode's guest document, which reads it directly",
        how: "Documented, not handled (OR-2026-12-05-host-window-box): which part of its own box is inside the window is the frame's own knowledge, learned from the browser by any frame, and it carries nothing of the host page's content. It does not count against a board pass (CONTRIBUTING.md, \"The review board's rule\"). What each engine acts on differs (the ledger row `host-window-lazy-rendering`)",
        by: ['documented'],
        engines: ALL,
        tests: ['test/e2e/sealed-host-window.spec.ts'],
        sealed: { standing: 'remains', note: "the view's markup keeps `loading` and its CSS keeps `content-visibility`, as any frame's does: what the guest reads back is which part of its own box the window shows or comes near, never the host page's content" },
        residuals: {
            lazyImage: {
                what: "an `img` with `loading=\"lazy\"` loads when the host page scrolls near it (Firefox and WebKit; on Chromium the image did not load in the view), and the guest reads the load as a change in its own layout: which part of its own box the window comes near, one fact of the frame's own, with nothing of the host page's content (OR-2026-12-05-host-window-box; BD12:EMBEDDER-2)",
                tests: ['test/e2e/sealed-host-window.spec.ts'],
            },
            contentVisibility: {
                what: "an element with `content-visibility: auto` is laid out when the host page scrolls near it (Chromium and Firefox; WebKit lays it out at once), and the guest reads that as a change in its own layout: the same one fact (OR-2026-12-05-host-window-box; BD12:EMBEDDER-4)",
                tests: ['test/e2e/sealed-host-window.spec.ts'],
            },
        },
    },
    cursorImage: {
        channel: "The browser's pointer over the host page: a `cursor` of the guest's CSS that names a registered image is drawn where the pointer is, and an engine that draws it whole lets its pixels reach past the element's edge, over the host page, while the click lands in the sandbox (BD12:EMBEDDER-6)",
        inheritedBy: "strict and sealed mode's view, whose CSS keeps `cursor`, and a registered image in it only through a registered stylesheet the guest links (a `<style>`, a style attribute and `set({ css })` keep no URL the view did not mint, and the view mints none for them); cooperative and worker mode's guest document",
        how: "Documented, not handled (OR-2026-12-05-cursor-image): the pointer is inside the element and the image is at most 128 × 128 px (256 px images are refused on all three engines), so its pixels reach at most 128 px outside the element's box, and the click lands in the sandbox, never on the host page. Firefox draws the image across the edge; Chromium and WebKit (GTK) show an image cursor only while it lies wholly inside the frame (the ledger row `custom-cursor-image`). The embedder keeps controls that act more than 128 px from an edge of the element where Firefox users matter",
        by: ['documented'],
        engines: ['firefox'],
        tests: ['test/e2e/sealed-host-window.spec.ts'],
        sealed: { standing: 'remains', note: "the view admits a registered image as `cursor` through a registered stylesheet the guest links; the guest cannot draw it further than 128 px from the pointer, which is inside the element" },
        residuals: {
            imageAcrossEdge: {
                what: "a registered image a linked registered stylesheet of the guest's sets as `cursor` is drawn over the host page, at most 128 px outside the element's box, where the engine draws it across the edge (Firefox; Chromium and WebKit GTK hold; Safari on macOS and the Windows builds are not measured): a false pointer over a control of the host page that is within 128 px of the element, whose click lands in the sandbox (OR-2026-12-05-cursor-image; BD12:EMBEDDER-6)",
                tests: ['test/e2e/sealed-host-window.spec.ts'],
            },
        },
    },
    hostPresentation: {
        channel: "The host page's own presentation state, which an engine hands an embedded document through the media features it evaluates: its colour scheme (`color-scheme` is inherited, so a frame that states none takes the host page's, from its root, the element or an ancestor, or its `<meta name=\"color-scheme\">` through `normal`; Firefox makes the frame's document prefer the frame's used scheme: `prefers-color-scheme`), its CSS `zoom` on the element or an ancestor (Chromium scales the frame's `resolution` and `devicePixelRatio`), whether it shows an element fullscreen (Chromium and Firefox match `display-mode: fullscreen` in every frame of the page), and whether it is being printed (a print lays every frame of the page out again for print: its `print` media matches, and Chromium loads its lazy images)",
        inheritedBy: "every frame of the sandbox: strict and sealed mode's view, whose CSS the guest writes (`@media` rules, the `media` and `sizes` attributes, a `srcset`'s density) and whose layout it reads back (`rect`, the scroll extents of a scroller of its own); cooperative mode's guest document, which reads them with `matchMedia`",
        how: "Documented, not handled (OR-2026-12-13-host-presentation): the frame's style states none of the three, so each engine hands them on as any frame of the page receives them, the residuals `hostColorScheme`, `hostZoom` and `hostFullscreen` (each engine's cells are the ledger row `host-presentation`, which test/e2e/host-presentation.spec.ts records); the host page printed is the same kind, documented, not handled (OR-2026-12-18-host-print), the residual `hostPrint` (the ledger row `host-print`, which test/e2e/view-host-print.spec.ts records)",
        by: ['documented'],
        engines: ALL,
        tests: ['test/e2e/host-presentation.spec.ts', 'test/unit/sealed-reach.test.ts', 'test/e2e/view-host-print.spec.ts'],
        sealed: { standing: 'remains', note: "the view is a frame of the host page's as any other: the guest's CSS reads the host page's colour scheme on Firefox, its zoom on Chromium and its fullscreen on Chromium and Firefox, one fact each, and that the host page is printed, one bit per print, as any frame of the page reads them" },
        residuals: {
            hostColorScheme: {
                what: "on Firefox the view prefers the colour scheme the frame inherits from the host page (a `color-scheme` on its root, the element or an ancestor, or its `<meta name=\"color-scheme\">`), before and after the mount, and the guest reads it back as layout through `prefers-color-scheme`: one fact of the host page's presentation, such as a dark theme the page keeps for its user. Chromium and WebKit make the view prefer the user's scheme (docs/API.md#warning-presentation)",
                tests: ['test/e2e/host-presentation.spec.ts'],
            },
            hostZoom: {
                what: "the host page's CSS `zoom` on the element or an ancestor scales the view's `resolution` (and `devicePixelRatio`) on Chromium, and the guest reads the factor back as layout, as finely as its rules are written (a `min-resolution` query, a `srcset`'s density): one fact of the host page's presentation, such as a zoom setting the page keeps for its user. Firefox and WebKit leave the view's resolution at the device's (docs/API.md#warning-presentation)",
                tests: ['test/e2e/host-presentation.spec.ts'],
            },
            hostFullscreen: {
                what: "while the host page shows an element of its own fullscreen, the view matches `display-mode: fullscreen` on Chromium and Firefox, and the guest reads that back as layout: one bit, whether the host page is fullscreen, which the user's act started and which any frame of the page reads the same way. WebKit does not match it (docs/API.md#warning-presentation)",
                tests: ['test/e2e/host-presentation.spec.ts'],
            },
            hostPrint: {
                what: "printing the host page lays the view out again for print, as every frame of the page: its `print` media matches (on all three engines while Playwright emulates the host page's media as print), so a `@media print` rule of the guest's applies and the layout it changes raises a scroll event the guest hears, and Chromium 159 loads the view's lazy images for the print (`page.pdf()`; the extent of a scroller holding one, 30025 px, became 30035), which the guest reads at its next readback: one bit, that the host page was printed. Firefox and WebKit print nothing in Playwright, so a real print there is not measured (the ledger row `host-print`). Reach: a Chromium-based browser (about two thirds of browsing) for the lazy image, every engine for the print media, × users who print the page while the guest is mounted (unmeasured; an estimate: rare). Amount: one bit per print. Documented, not handled (OR-2026-12-18-host-print; BD15:EGRESS-2; docs/API.md#warning-presentation)",
                tests: ['test/e2e/view-host-print.spec.ts'],
            },
        },
    },
    thread: {
        channel: "The host page's thread and process: the strict view and the cooperative frame can share them",
        inheritedBy: 'strict mode on Firefox, WebKit, Android and the headless shell; cooperative mode on WebKit and in some Chromium environments',
        how: 'Documented: availability is a stated bound (the view\'s budgets, the repeated-overrun rule), and `terminate()` or removing the element gives the host page back',
        by: ['documented'],
        engines: ALL,
        tests: ['test/e2e/view-bound.spec.ts', 'test/unit/view-bound.test.ts', 'test/e2e/view-budget.spec.ts'],
        sealed: { standing: 'remains', note: "the view shares the host page's thread as strict mode's does" },
        residuals: {
            viewRendering: {
                what: "what the guest renders and sets is applied in the view, on the host page's thread on Firefox, WebKit, Android WebView and Chromium's headless shell: an availability cost, bounded by the view's budgets and the repeated-overrun rule (docs/API.md, the view's cost to the host page)",
                tests: ['test/e2e/view-bound.spec.ts', 'test/unit/view-bound.test.ts', 'test/e2e/view-budget.spec.ts'],
            },
            hostPasses: {
                what: "the element's own passes over guest content (HOST_PASSES: the config's `html`, the entry, the registered files, the guest's frames) run in the host page's realm, on its thread, on every engine: each linear in what it takes, which a cap of the library's bounds (VIEW_RENDER_MAX_LENGTH, MAX_TOTAL_BYTES, RPC_MAX_INBOUND_BYTES and the rest), so an availability cost of a build or a frame (BD7:LIM-2)",
                tests: ['test/unit/host-passes-scaling.test.ts', 'test/unit/host-passes.test.ts'],
            },
        },
    },
} as const satisfies Record<string, InheritedContextRow>;

export type InheritedContextId = keyof typeof INHERITED_CONTEXT;

/** The rows in table order, with their ids. */
export const inheritedContextRows = (): Array<InheritedContextRow & { readonly id: InheritedContextId }> =>
    (Object.keys(INHERITED_CONTEXT) as InheritedContextId[]).map(id => ({ id, ...(INHERITED_CONTEXT[id] as InheritedContextRow) }));
