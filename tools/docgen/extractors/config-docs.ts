/**
 * The words of docs/API.md's Configuration table that the config schema (src/lib/config-schema.ts) does not hold: each
 * option's type and what it does. The option, its default and its modes come from CONFIG_SCHEMA (`documented`, `modes`).
 * The keys are the schema's options but the removed ones, so a new option fails to type-check here until it has a row;
 * the order is the table's. In `what`, `{safeCapabilities}` and `{unsafeCapabilities}` stand for the lists in
 * src/csp-directives.ts, and `{VIEW_RENDER_MAX_LENGTH}` and `{MAX_LINKS}` for those limits' values. Prose, edited here and rendered by
 * extractors/config.ts.
 */
import type { OptionName, CONFIG_SCHEMA } from '../../../src/lib/config-schema';

export interface OptionWords {
    /** The Type cell, as Markdown. */
    readonly type: string;
    /** The Modes cell where it is not the schema's list (`mode` applies to every mode, and says so with a dash). */
    readonly modes?: string;
    /** Said after the schema's modes. */
    readonly modesNote?: string;
    /** The "What it does" cell, as Markdown. */
    readonly what: string;
}

type Documented = { [K in OptionName]: (typeof CONFIG_SCHEMA)[K] extends { readonly removed: string } ? never : K }[OptionName];

export const OPTION_WORDS: Record<Documented, OptionWords> = {
    mode: { type: "`'strict' | 'sealed' | 'cooperative' | 'worker'`", modes: '—',
        what: "Where guest code runs; see [Modes](#modes). `'sealed'`, the default, is strict mode with no network: grants that name `origins` or `fetchBridge`, with the mode written or left out, make `start()` throw, with the message `` origins and fetchBridge open the network, which sealed mode (the default) does not have: set `mode: 'strict'` ``. To open the network, name `mode: 'strict'`. Any other value makes `start()` throw a `TypeError`, with the message `unknown mode: not strict, sealed, cooperative or worker`; for `'iframe'` (the name of `'cooperative'` before) the message says so." },
    html: { type: "`string`",
        what: "The initial view (strict and sealed mode) or the guest document (cooperative mode). In strict and sealed mode its `<script>` elements and `on…` handler attributes never run, and markup that holds any warns once per element, once the view has rendered it: ``sealed mode (the default) runs no script in `html`; …`` (in strict mode ``strict mode runs no script in `html`; …``); and markup longer than `VIEW_RENDER_MAX_LENGTH` ({VIEW_RENDER_MAX_LENGTH}) characters, the most one render takes,  makes `start()` throw a `TypeError` with its message, before anything reads it; so does a value that is not a string. Empty means `<div id=\"root\"></div>`. Ignored in worker mode." },
    capabilities: { type: "`SafeCapability[]`",
        what: "Sandbox flags that keep the guest inside the frame: {safeCapabilities}. Anything else makes `start()` throw a `TypeError`. Worker mode always adds `allow-scripts`; strict and sealed mode always have `allow-scripts allow-forms` (listing either there changes nothing)." },
    unsafeCapabilities: { type: "`UnsafeCapability[]`",
        what: "Capabilities that act outside the frame: {unsafeCapabilities}. Each one enabled warns once. `allow-forms` lets guest forms submit: `form-action 'none'` refuses the submission inside the frame, but one opened in a new tab by a user's own modifier click is not checked against it in Chromium. `allow-pointer-lock` and `fullscreen` let a guest hide the cursor, capture relative input or draw over the whole screen, so each can imitate host or browser UI. `fullscreen` is granted as `allow=\"fullscreen *\"` (a Permissions Policy feature), the rest as sandbox flags. Dropped with a warning in strict and sealed mode. Without `allow-popups` guest code opens no window, but in cooperative mode the user's own Ctrl-, Shift- or middle-click, or Ctrl/Shift+Enter, on a guest link opens it in a new tab in Chromium and Firefox (platform behaviour of any sandboxed frame; see [Modes](#modes)). On Chromium the sandbox's frame is credentialless, so a popup that `allow-popups` lets the guest open has no opener: the guest's `window.open()` returns `null`, though the page opens." },
    scriptUnsafe: { type: "`boolean`",
        what: "A boolean (anything else makes `start()` throw a `TypeError`). Adds `'unsafe-eval'` to the guest policy (strings run as code; WebAssembly too) and, in the build with the network modes, enables [`execute()`](#executecode). For testing; warns once per element. Your page's policy still applies to every string, and reports each one it refuses, to the guest's realm with its text and to your report endpoint with a sample ([Host page policy](#host-page-policy)). Not in sealed mode: sealed grants with `true` make `start()` throw, with the message `` scriptUnsafe runs strings as code, which sealed mode (the default) does not: set `mode: 'strict'` ``; without it, strict and sealed mode's worker refuses every string run as code itself, with the library's `EvalError`." },
    origins: { type: "`SandboxOrigins`", modesNote: " (strict: no `scripts`)",
        what: "The exact origins the guest may load each kind from: connections, images, styles, fonts, media, scripts. Not in sealed mode: sealed grants that name it make `start()` throw. See [below](#origins)." },
    hostContentSecurityPolicy: { type: "`string | false`",
        what: "Your page's Content-Security-Policy as text (one or more policies, as a header or `<meta>` carries them), so that the library drops the `origins.connect` and `fetchBridge.allow` entries it refuses, on every engine; `false` when your page sends none. Left out, every `origins.connect` and `fetchBridge.allow` entry is dropped, with one warning: the library never asks the page for its policy. A browser without Trusted Types (Firefox) applies your page's `require-trusted-types-for` and `trusted-types` only from the text you pass ([Trusted Types without the browser](#trusted-types-without-the-browser)). See [Host page policy](#host-page-policy)." },
    entry: { type: "`string`",
        what: "The path of a JavaScript file of the app's that the worker runs first. Ignored with a warning in other modes. One that names no JavaScript file of the app's makes `start()` throw a `TypeError`. A build ends with a reason if the files do not hold it (a commit can remove it: `the guest entry is not a registered JavaScript file`; the reason does not quote the entry), and if its text holds `import` followed by `(`, in code, a string or a comment (`the guest entry calls import(), …`): the worker's policy admits no module, and your page's policy would report the URL." },
    watchdogTimeout: { type: "`number` (ms)",
        what: "Terminates a guest that stops answering for this long (`the guest stopped responding (watchdog)`). `0` is off; anything but `0` or a finite number `> 0` makes `start()` throw a `TypeError`. Bounds a looping guest in strict, sealed and worker mode on every browser, and in cooperative mode only where the browser runs the frame in its own process. Starts at `ready`, so it covers the guest's startup scripts too. Needs the guest bootstrap to run. [ADR-003](ADR-003-lifecycle-and-liveness.md)" },
    workerExecutionTimeout: { type: "`number` (ms)",
        what: "A deadline for each `execute()`, this long after the element posts the code, at which the guest's event loop must be free: the element pings the guest, and if no answer arrives within `EXECUTION_TIMEOUT_GRACE_MS` the sandbox ends: a `sandbox-log` line `Execution Timeout` (`source: 'host'`), then `terminated` with `the executed code ran longer than workerExecutionTimeout`. See [`execute()`](#executecode). Sealed mode runs no `execute()`, so the option is ignored there, silently: `watchdogTimeout` is the bound for an app that loops. `0` is off; in worker and strict mode anything but `0` or a finite number `> 0` makes `start()` throw a `TypeError`." },
    autoResize: { type: "`boolean`",
        what: "A boolean (anything else makes `start()` throw a `TypeError`, except in worker mode, which ignores it). The element's height follows the guest's content height, from `ready` on (the guest document may still be loading then); see [Limits](#limits) for the bounds. In worker mode it does nothing, with one warning. Without it, the height is left to your CSS." },
    fetchBridge: { type: "`FetchBridgeConfig`",
        what: "Opens [`sandboxFetch()`](#sandboxfetch); the host decides each request, and a hidden frame with an opaque origin makes it (the target sees `Origin: null`). A config without it turns the bridge off (`sandboxFetch()` rejects with `FETCH_NOT_ALLOWED`). Not in sealed mode: sealed grants that name it make `start()` throw. [ADR-006](ADR-006-fetch-bridge.md)" },
    callLimits: { type: "`CallLimits`",
        what: "The per-second budget of the calls the guest makes, per environment; see [below](#calllimits)." },
    allowAnimations: { type: "`boolean`",
        what: "Whether CSS animations and transitions run in the view. **While `true`, they run on your page's main thread wherever the browser runs the view there (Firefox, Safari and WebKit, Android, Chromium without sandboxed-iframe isolation), and the view's time budget does not bound them: a guest can keep your page 80–98% busy.** `false` removes them (elements show their end state). Left out or `false` removes them; a value that is not a boolean makes `start()` throw a `TypeError` in strict and sealed mode. Ignored with a warning in other modes. See [below](#allowanimations-and-allowautoplay)." },
    allowAutoplay: { type: "`boolean`",
        what: "Whether `<video autoplay>` and `<audio autoplay>` in the view start on their own; while `false` the `autoplay` attribute is removed and media plays only when the user starts it. With `true`, playing media costs your page's main thread where the view shares it (measured up to +6 points for 20 looping videos), outside the time budget. Left out or `false` keeps it off; a value that is not a boolean makes `start()` throw a `TypeError` in strict and sealed mode. Ignored with a warning in other modes. See [below](#allowanimations-and-allowautoplay)." },
    allowFieldContentStyles: { type: "`boolean`",
        what: "Whether the guest's CSS may use `:placeholder-shown` (a floating label) and `field-sizing` (a field that grows with what it holds), in its stylesheets and `style` attributes. **While `true`, the default, on Chromium the guest can learn during an autofill preview which fields of the user's saved address or card hold a value, never the values.** `false` takes both names out, and the cost with them. `:autofill`, its aliases, the `-internal-` states and every other pseudo-class off the view's list are out whatever the value. Left out or `true` admits both; a value that is not a boolean makes `start()` throw a `TypeError` in strict and sealed mode. Ignored with a warning in other modes. See [Forms and the browser's autofill](#forms-and-the-browsers-autofill)." },
    guestWrites: { type: "`boolean`",
        what: "A boolean (anything else makes `start()` throw a `TypeError`). The guest's [`sandboxFiles.write()` and `remove()`](#sandboxfiles) are recorded by the element as pending changes of this environment; they reach the files only through [`commitGuestWrites()`](#commitguestwriteswrites-options). See [Guest writes](#guest-writes)." },
    links: { type: "`readonly string[]`",
        what: "The `https:` URLs the user's click on a link of the app's opens, each in a new tab with no opener and no referrer: the app writes `<a href=\"…\">` with a listed URL, character for character, and the element opens its own copy. At most `MAX_LINKS` ({MAX_LINKS}) URLs, each equal to its own serialisation and without credentials; a list that breaks a rule makes `start()` throw a `TypeError` that names the rule, in every mode. Ignored with a warning in other modes. See [Links](#links)." },
};
