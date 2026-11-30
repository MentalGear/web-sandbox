/**
 * The realms registry (S76): every realm the library runs in or hears from, the functions it stringifies into each,
 * and the channels each speaks on (src/lib/frames.ts, CHANNELS). One list, which the source scans of the stringified
 * code read (the frame-field scan, the capture-point scan, the read-once scan and the typeof-then-read scan, below) and
 * the generated docs render; test/unit/structural.test.ts checks that it names every function the library stringifies,
 * and the module that declares it.
 *
 * Data only, imported by tests and the docs: the library's own code takes nothing from it at run time.
 */
import type { EgressRealm } from './egress';
import type { ChannelId } from './frames';

export interface RealmRow {
    readonly summary: string;
    /** Whether guest code runs there. */
    readonly guestCode: boolean;
    /** Where the library builds the realm's source text from the stringified functions, or null for none. */
    readonly builder: string | null;
    readonly channels: readonly ChannelId[];
    /** The realm's name in the egress table (src/lib/egress.ts), or null where the table has no row for it. */
    readonly egress: EgressRealm | null;
}

export const REALMS = {
    'host': {
        summary: "The host page's window: the element, its listeners, and the host end of every port.",
        guestCode: false,
        builder: null,
        channels: ['announcement', 'logic-port', 'view-port', 'view-init', 'bridge-init', 'bridge-port'],
        egress: 'host',
    },
    'wrapper': {
        summary: "The sandbox frame's document: in sealed mode the served file (sealed-document.ts), which holds the view in its static markup; in the network modes the `srcdoc` wrapper (srcdoc-documents.ts), which holds the guest frame or strict mode's view. It runs no script of the guest's.",
        guestCode: false,
        builder: null,
        channels: [],
        egress: null,
    },
    'cooperative': {
        summary: "Cooperative mode's guest document: the bootstrap, then the guest's markup and scripts.",
        guestCode: true,
        builder: 'src/lib/network-host.ts, _getSandboxCommsScript',
        channels: ['announcement', 'logic-port'],
        egress: 'cooperative',
    },
    'worker-frame': {
        summary: "Worker mode's frame document: it spawns the guest's worker and announces its port; no guest code or markup.",
        guestCode: false,
        builder: 'src/lib/network-host.ts, _getWorkerBootstrapScript',
        channels: ['announcement', 'worker'],
        egress: 'frame',
    },
    'worker': {
        summary: "Worker mode's guest worker: the globals allowlist and the bootstrap, then the guest's code.",
        guestCode: true,
        builder: 'src/lib/network-host.ts, _getWorkerBootstrapScript',
        channels: ['logic-port', 'worker'],
        egress: 'worker',
    },
    'view': {
        summary: "The view document of strict and sealed mode: it renders the guest's markup, spawns the guest's worker, and runs no guest code; in sealed mode it also makes its files from the app's (the stylesheet scans and the cut) and joins the worker's source (view-passes.ts).",
        guestCode: false,
        builder: 'src/lib/in-sandbox-view.ts, viewBootstrapSource',
        channels: ['announcement', 'view-init', 'view-port', 'render-port', 'worker'],
        egress: 'view',
    },
    'strict-worker': {
        summary: "The guest worker of strict and sealed mode: the scope check, in sealed mode the scan of the entry, the globals allowlist, the bootstrap, the prelude and the code-from-string refusal, then the guest's entry.",
        guestCode: true,
        builder: 'src/host.ts, _preludeStatements (strict mode: network-host.ts, _getStrictWorkerSource; sealed mode: _workerPrelude, which the view joins: view-passes.ts, workerSource)',
        channels: ['logic-port', 'render-port', 'worker'],
        egress: 'worker',
    },
    'bridge-frame': {
        summary: "The fetch bridge's frame (bridge-frame.ts): a hidden frame of the element's with an opaque origin, which makes every request the host decided; no guest code or markup, and the guest has no handle on it.",
        guestCode: false,
        builder: 'src/lib/network-install.ts, BRIDGE_BOOTSTRAP',
        channels: ['announcement', 'bridge-init', 'bridge-port'],
        egress: 'bridge-frame',
    },
} as const satisfies Record<string, RealmRow>;

export type RealmId = keyof typeof REALMS;

/**
 * The realms only the network modes build (ADR-009): cooperative mode's guest document, worker mode's frame and worker,
 * and the fetch bridge's frame. The default build builds none of them, so a function stringified into these alone is
 * not in its bundle (test/unit/default-build.test.ts).
 */
export const NETWORK_MODE_REALMS = ['cooperative', 'worker-frame', 'worker', 'bridge-frame'] as const satisfies readonly RealmId[];

/** A scan of the stringified code applies (true), or the reason it does not. */
export type Scan = true | string;

export interface StringifiedRow {
    /** The module that declares it. */
    readonly module: string;
    readonly realms: readonly RealmId[];
    /**
     * The capture-point scan (class G): after its captured list, the text names no
     * global and calls nothing through a prototype the guest can patch. It applies where the function's closures
     * outlive the start of guest code in a realm that runs it.
     */
    readonly capture: Scan;
    /** The read-once scan (class G; test/unit/read-once.test.ts): a property of one value is read once per function. */
    readonly readOnce: Scan;
    /** The typeof-then-read scan (R4:C-1): no `typeof x.p … x.p` in one statement. */
    readonly typeofRead: Scan;
}

/** In a realm where the guest's code comes in scripts of its own, whose declarations are bound only when each runs. */
const RUNS_FIRST = 'it runs to its end before any guest code, and leaves no closure behind';
/**
 * The strict worker's prelude and entry are one script, whose declarations are bound before any of it runs: an entry that
 * escapes its own scope has its top-level `var`s and functions bound to global names before the prelude's first
 * statement, each an own property of the global object, writable and not configurable. The scope check (assertEntryScoped)
 * refuses to go on once it finds one (BD9:CHL-1, BD10:OPEN-1), so what runs after it has passed finds every global name
 * and every property of the global object's chain the platform's: no top-level `var` or function of the entry's exists,
 * and a top-level let, const or class is no property of the global object and is in its temporal dead zone, where a
 * bare read throws and ends the build.
 */
const AFTER_SCOPE_CHECK = "it runs to its end before any guest code, and leaves no closure behind; in the strict worker after the scope check has passed, so every global name it reads is the platform's (a top-level let, const or class of the entry's throws when read, which ends the build)";
/**
 * What runs before the scope check has passed, the check itself included (BD9:CHL-1): any global name may then be bound
 * to a function the entry declared at the top level of the script, or to the `undefined` of its `var`, so the text names
 * no free identifier but its parameters, and reads no property of them (the scope-check scan,
 * test/unit/scope-check-names.test.ts). It reaches intrinsics through syntax only: an object literal's constructor, a
 * primitive's methods, a caught error's prototype.
 */
export const BEFORE_SCOPE_CHECK = 'it runs before the scope check has passed, when any global name may be a declaration of the entry\'s: it names no free identifier but its parameters, and reads no property of them (the scope-check scan)';
const NO_GUEST = 'its realm runs no guest code';
const VIEW_STATEMENTS = "in-sandbox-view.ts's own: the typeof-then-read statement scan covers it";
const OWN_RECORDS = 'it reads a string and the tokens and references it makes itself, in realms that run no guest code';

/** Every function the library stringifies into a realm. */
export const STRINGIFIED = {
    inSandboxScript: { module: 'src/lib/in-sandbox-script.ts', realms: ['cooperative', 'worker', 'strict-worker'], capture: true, readOnce: true, typeofRead: true },
    requestGate: { module: 'src/lib/request-gate.ts', realms: ['cooperative', 'worker', 'strict-worker'], capture: true, readOnce: true, typeofRead: true },
    createBroker: { module: 'src/lib/rpc.ts', realms: ['cooperative', 'worker', 'strict-worker'], capture: true, readOnce: true, typeofRead: true },
    createSizeOf: { module: 'src/lib/structured-size.ts', realms: ['cooperative', 'worker', 'strict-worker'], capture: true, readOnce: true, typeofRead: true },
    inSandboxFiles: { module: 'src/lib/in-sandbox-files.ts', realms: ['cooperative', 'worker', 'strict-worker', 'view'], capture: true, readOnce: true, typeofRead: true },
    inSandboxImportMap: { module: 'src/lib/in-sandbox-files.ts', realms: ['cooperative'], capture: RUNS_FIRST, readOnce: true, typeofRead: true },
    inSandboxMarkup: { module: 'src/lib/in-sandbox-files.ts', realms: ['cooperative'], capture: RUNS_FIRST, readOnce: true, typeofRead: true },
    keepOnlyWorkerGlobals: { module: 'src/lib/worker-globals.ts', realms: ['worker', 'strict-worker'], capture: AFTER_SCOPE_CHECK, readOnce: true, typeofRead: AFTER_SCOPE_CHECK },
    removeSecureContextOnly: { module: 'src/lib/worker-globals.ts', realms: ['strict-worker'], capture: AFTER_SCOPE_CHECK, readOnce: true, typeofRead: AFTER_SCOPE_CHECK },
    workerBootstrap: { module: 'src/lib/worker-bootstrap.ts', realms: ['worker-frame'], capture: NO_GUEST, readOnce: true, typeofRead: true },
    assertEntryScoped: { module: 'src/lib/in-sandbox-view.ts', realms: ['strict-worker'], capture: BEFORE_SCOPE_CHECK, readOnce: VIEW_STATEMENTS, typeofRead: true },
    inStrictWorker: { module: 'src/lib/in-sandbox-view.ts', realms: ['strict-worker'], capture: true, readOnce: VIEW_STATEMENTS, typeofRead: true },
    refuseCodeFromStrings: { module: 'src/lib/code-from-strings.ts', realms: ['strict-worker'], capture: true, readOnce: true, typeofRead: true },
    inSandboxView: { module: 'src/lib/in-sandbox-view.ts', realms: ['view'], capture: NO_GUEST, readOnce: VIEW_STATEMENTS, typeofRead: true },
    sanitizeRender: { module: 'src/lib/in-sandbox-view.ts', realms: ['view'], capture: NO_GUEST, readOnce: VIEW_STATEMENTS, typeofRead: true },
    viewBudget: { module: 'src/lib/in-sandbox-view.ts', realms: ['view'], capture: NO_GUEST, readOnce: VIEW_STATEMENTS, typeofRead: true },
    cssLoadBound: { module: 'src/lib/in-sandbox-view.ts', realms: ['view'], capture: NO_GUEST, readOnce: VIEW_STATEMENTS, typeofRead: true },
    cssReferences: { module: 'src/lib/css-references.ts', realms: ['view'], capture: NO_GUEST, readOnce: OWN_RECORDS, typeofRead: true },
    withKeptReferences: { module: 'src/lib/css-references.ts', realms: ['view'], capture: NO_GUEST, readOnce: OWN_RECORDS, typeofRead: true },
    keepsUrl: { module: 'src/lib/css-references.ts', realms: ['view'], capture: NO_GUEST, readOnce: 'it reads a string it is given and calls the function it is given, in a realm that runs no guest code', typeofRead: true },
    styleMarkup: { module: 'src/lib/style-markup.ts', realms: ['view'], capture: NO_GUEST, readOnce: 'it reads strings it is given and the matches it makes itself, in a realm that runs no guest code', typeofRead: true },
    viewInputOutbox: { module: 'src/lib/in-sandbox-view.ts', realms: ['view'], capture: NO_GUEST, readOnce: VIEW_STATEMENTS, typeofRead: true },
    viewControlNames: { module: 'src/lib/in-sandbox-view.ts', realms: ['view'], capture: NO_GUEST, readOnce: VIEW_STATEMENTS, typeofRead: true },
    isStyleProperty: { module: 'src/lib/in-sandbox-view.ts', realms: ['view', 'strict-worker'], capture: 'it names no global and calls only the function it is given (the strict prelude gives it a captured charCodeAt)', readOnce: 'its arguments are a string and a list of the library\'s, never an object of the guest\'s', typeofRead: true },
    takeGateViolations: { module: 'src/lib/startup-gates.ts', realms: ['strict-worker'], capture: true, readOnce: true, typeofRead: true },
    workerGates: { module: 'src/lib/startup-gates.ts', realms: ['strict-worker'], capture: 'it and the function it answers run to their end before any guest code (the second right after the globals allowlist), and the one listener it leaves, on a failed gate, is in a worker whose script stopped there, so no guest code ever runs beside it', readOnce: true, typeofRead: true },
    entryHoldsNoImport: { module: 'src/lib/entry-imports.ts', realms: ['strict-worker'], capture: AFTER_SCOPE_CHECK, readOnce: OWN_RECORDS, typeofRead: true },
    importExpressionAt: { module: 'src/lib/entry-imports.ts', realms: ['strict-worker'], capture: AFTER_SCOPE_CHECK, readOnce: OWN_RECORDS, typeofRead: true },
    pastTrivia: { module: 'src/lib/entry-imports.ts', realms: ['strict-worker'], capture: AFTER_SCOPE_CHECK, readOnce: OWN_RECORDS, typeofRead: true },
    viewFilesPlan: { module: 'src/lib/view-passes.ts', realms: ['view'], capture: NO_GUEST, readOnce: OWN_RECORDS, typeofRead: true },
    workerSource: { module: 'src/lib/view-passes.ts', realms: ['view'], capture: NO_GUEST, readOnce: OWN_RECORDS, typeofRead: true },
    checkSandboxEnvironment: { module: 'src/lib/environment-check.ts', realms: ['cooperative', 'worker-frame', 'view', 'bridge-frame'], capture: RUNS_FIRST, readOnce: true, typeofRead: true },
    inBridgeFrame: { module: 'src/lib/in-bridge-frame.ts', realms: ['bridge-frame'], capture: NO_GUEST, readOnce: true, typeofRead: true },
} as const satisfies Record<string, StringifiedRow>;

export type StringifiedName = keyof typeof STRINGIFIED;

/** The stringified functions a scan applies to. */
export function scanned(scan: 'capture' | 'readOnce' | 'typeofRead'): StringifiedName[] {
    return (Object.keys(STRINGIFIED) as StringifiedName[]).filter(name => STRINGIFIED[name][scan] === true);
}

/** The stringified functions that run before the scope check has passed ({@link BEFORE_SCOPE_CHECK}). */
export function beforeScopeCheck(): StringifiedName[] {
    return (Object.keys(STRINGIFIED) as StringifiedName[]).filter(name => STRINGIFIED[name].capture === BEFORE_SCOPE_CHECK);
}
