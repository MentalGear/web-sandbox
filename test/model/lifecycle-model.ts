/**
 * The lifecycle reference model of `<web-sandbox>` (backlog S61.2, S65), written from README.md and docs/API.md:
 * docs/research/17_formal_methods/lifecycle-model.md describes the model and what it found (LM-n).
 *
 * Pure TypeScript, no DOM: the model's state, one transition per operation (its preconditions, the state it leads to and
 * the events it must dispatch synchronously) and the checks on what the element is observed to do afterwards (events
 * from tasks, call settlements, guest-write announcements). test/model/runner.ts drives the real element in a page and
 * feeds every observation here; test/unit/lifecycle-model.test.ts checks the model itself on the round reports' traces.
 *
 * The rules of S64 that the model holds the element to:
 * - one app per element (design 01, I1): a start() that succeeds binds it for the element's life, a second start() and
 *   one whose arguments are unusable throw and change nothing; an element with no app builds nothing: inserted, reset
 *   or terminated, it stays `idle` and dispatches nothing;
 * - a termination holds until reset() (S107): removed, moved, adopted or inserted, a terminated element stays
 *   `terminated` and builds nothing, and the event of a build's termination still comes, in its task;
 * - `ready` is the only flush point: a call made while `loading` that settles before `ready` (its timeout) never runs;
 * - one "no repeat" rule for every `terminated`: a build started while a `terminated` is dispatched and refused with that
 *   very reason ends `terminated` without another event;
 * - every event detail is frozen, deeply;
 * - a guest call heavier than `callLimits.maxBytesPerSecond` is `ARGS_NOT_TRANSFERABLE`, and so is every guest write then;
 * - one diff for guest writes: exactly one `fileswritten` per change of what `listGuestWrites()` shows at a path;
 * - the autonomous terminations (watchdog, `workerExecutionTimeout`, entry failure, the load deadline) only when the
 *   environment allows them. The uncaught budget, `VIEW_MAX_OPERATION_MS` and `VIEW_MAX_DISTINCT_URLS` are never
 *   approached by the generator, so their terminations are divergences here (they have their own specs). The view's
 *   first overrun (backlog S72) is a host line allowed in any standing strict environment: it is wall time, which a
 *   loaded machine can push past the limit, and it changes no state; the second overrun's termination stays a divergence.
 * - sealed mode's check of its served file (design 03, "The check of the file"), where the runner serves one
 *   (`servedFile`; the strict view is then the served file's): a build of a registration that has no answer yet waits
 *   for the check and is never `ready` before it answered; an answer is the registration's (`fileAnswered`), so a finding
 *   ends the builds that waited for it (from a task) and refuses every later one up front, under the no-repeat rule;
 *   terminate(), reset() and removal during the wait act as on any `loading` build.
 * - the start-up order (design 03, "The start-up order"), where the runner gives every strict build's start-up a finding
 *   (`startupFinding`: the view's announcement states another version, or a gate of the view's or the worker's failed):
 *   such a build is never `ready`, and ends with that finding while `loading`; terminate(), reset() and removal before
 *   it act as on any `loading` build.
 * - sealed mode (ADR-008), the default build's one mode (ADR-009), as docs/API.md and the config schema state it:
 *   strict mode's view with no network, so its view is the served file (`servedFile`, checked as above) and its guest
 *   agent is its entry. `start()` throws for `scriptUnsafe: true` (`sealedScriptUnsafe`, BD6:ISO-1), and on the default
 *   build for `origins`, `fetchBridge` and a network mode (`networkModesOff`); `workerExecutionTimeout` is not read, any
 *   value of it; the default build's element has no `execute()`; `sandboxFetch()` refuses in the guest with
 *   `FETCH_NOT_ALLOWED`, and no `fetch` record is made. An entry that calls import() is not refused up front, as strict
 *   mode's host page refuses it: its worker's prelude finds it (BUILD_FINDINGS.entryImport), so such a build is never
 *   `ready` and ends with that reason while `loading`, from a task.
 */

export type Mode = 'strict' | 'cooperative' | 'worker' | 'sealed';
/** The modes whose view is strict mode's, with the guest in the worker the view starts: strict, and sealed. */
export const strictView = (mode: Mode): boolean => mode === 'strict' || mode === 'sealed';
export type Where = 'none' | 'own' | 'foreign';
export type State = 'idle' | 'loading' | 'ready' | 'terminated';

/** A raw option value as the generator writes it: JSON has no NaN or Infinity, so those are tokens. */
export type Raw = number | string | boolean | null;

/**
 * The options of an app and its grants as a descriptor; the runner turns it into start()'s two arguments
 * (startArgumentsOf). `valid` names the kind of every option's value, not whether start() takes it: a non-boolean switch,
 * a timeout that is no delay or a bogus call limit makes start() throw (startRefused).
 */
export type ConfigDesc =
    | {
          kind: 'valid';
          mode: Mode;
          scriptUnsafe: Raw; // only a literal true enables it; any other non-boolean makes start() throw
          guestWrites: Raw; // the same
          watchdog: Raw | undefined;
          execTimeout: Raw | undefined;
          entry?: 'agent.js' | 'bad.js' | 'import.js' | 'missing.js';
          html: 'agent' | 'plain' | 'none';
          noScripts?: boolean; // cooperative mode without allow-scripts: no bootstrap
          fetch: boolean;
          limits: 'none' | 'tinyBytes' | 'fewCalls' | 'bogus';
          variant: number; // distinguishes otherwise equal configs
      }
    | { kind: 'unknownMode'; mode: string | number }
    | { kind: 'unusable'; why: 'function' | 'notObject' | 'origins' | 'originsList' | 'networkMode' };

/** A guest step, run by the agent's `act(spec)`; `env` and `id` are filled in by the runner. */
export type GuestSpec =
    | { k: 'mark' }
    | { k: 'log'; n: number }
    | { k: 'throw' }
    | { k: 'uncaught' }
    | { k: 'busy'; ms: number }
    | { k: 'wait'; ms: number }
    | { k: 'write'; path: string; text: string }
    | { k: 'remove'; path: string }
    | { k: 'fetch' }
    | { k: 'bgfetch' }
    | { k: 'callHost' }
    | { k: 'expose' };

export type ArgKind = 'plain' | 'function' | 'error' | 'getterThrow' | 'getter';

export type Cmd =
    | { op: 'insert' } // into the defining document (a move when it is already there; back from a foreign one)
    | { op: 'remove' }
    | { op: 'foreign' } // into a document of another window (an iframe's)
    | { op: 'start'; cfg: ConfigDesc; methods: 'echo' | 'throw' | null } // the app's files are START_FILES
    | { op: 'reset' }
    | { op: 'terminate'; reason: Raw | undefined }
    | { op: 'call'; method: 'act' | 'missing' | 'long'; spec: GuestSpec; timeout?: Raw; arg?: ArgKind; getter?: Cmd }
    | { op: 'execute'; code: 'agent' | 'mark' | 'busy' | 'nonstring' }
    | { op: 'listWrites' }
    | { op: 'commit'; paths: string[]; code: boolean }
    | { op: 'wait'; ms: number }
    | { op: 'settle' };

export type PlanEvent = 'ready' | 'terminated' | 'sandbox-log' | 'fileswritten' | 'fetch';
/** A re-entrant listener plan: the first `times` dispatches of `event` run `action` inside the listener. */
export interface Plan {
    event: PlanEvent;
    action: Cmd;
    times: number;
}

export interface Sequence {
    seed: number;
    mode: Mode;
    plans: Plan[];
    cmds: Cmd[];
}

// ---- documented texts and numbers --------------------------------------------------------------------------------

export const DEFAULT_TERMINATE_REASON = 'terminated by the host';
export const ENTRY_NOT_REGISTERED_REASON = 'the guest entry is not a registered JavaScript file';
export const ENTRY_IMPORT_REASON = 'the guest entry calls import() or a phase of it (import.source()), which loads nothing in strict and sealed mode: bundle its modules into the entry';
export const WATCHDOG_REASON = 'the guest stopped responding (watchdog)';
export const EXECUTION_TIMEOUT_REASON = 'the executed code ran longer than workerExecutionTimeout';
export const ENTRY_FAILED_REASON = 'the guest entry failed to start';
export const LOAD_TIMEOUT_REASONS = [
    'the sandbox did not finish loading',
    "the sandbox's startup script did not run: the host page's Content-Security-Policy must allow it (see docs/API.md#host-page-policy)",
];
export const LOAD_TIMEOUT_MS = 5000;
/** A served view that never announced itself, or a check of the file that did not answer, at the load deadline (API.md, the reasons). */
export const DOCUMENT_SILENT_REASON = "the document at documentUrl did not answer: the file is missing, the server answers its path with another page, a header on it refuses the framing or the view's script, or the host page's frame-src does not admit it (see docs/API.md#registering-the-element)";
export const RPC_SMALLEST_CALL_BYTES = 136; // "the smallest call measures about 136 bytes"
export const TINY_BYTES_BUDGET = 64; // below that: every guest call is ARGS_NOT_TRANSFERABLE
export const FEW_CALLS_BUDGET = 3;
export const AGENT_PATH = 'agent.js';
export const BAD_ENTRY_PATH = 'bad.js';
export const IMPORT_ENTRY_PATH = 'import.js';
/** The texts of the app's JavaScript files, as tokens (the runner's fileContent): the agent, an entry that throws, one that calls import(). */
export const AGENT_TEXT = 'AGENT';
export const BAD_ENTRY_TEXT = 'BAD';
export const IMPORT_ENTRY_TEXT = 'IMPORT';
/** The app's files every start() gives, as tokens: the agent, an entry that throws, one that calls import(), data. */
export const START_FILES: Readonly<Record<string, string>> = Object.freeze({ [AGENT_PATH]: AGENT_TEXT, [BAD_ENTRY_PATH]: BAD_ENTRY_TEXT, [IMPORT_ENTRY_PATH]: IMPORT_ENTRY_TEXT, 'data.txt': 'data' });
/**
 * What the guest writes over the agent's file, the strict app's usual entry: each of the entry texts, so a committed
 * write makes the next build's entry the agent again, one that throws, or one that calls import(). Never another text:
 * what an entry of some other text does when it runs is not the model's to predict.
 */
export const ENTRY_TEXTS: readonly string[] = Object.freeze([AGENT_TEXT, BAD_ENTRY_TEXT, IMPORT_ENTRY_TEXT]);

/** What start() receives for a raw token. */
export function rawValue(raw: Raw | undefined): unknown {
    if (raw === 'NaN') return NaN;
    if (raw === 'Infinity') return Infinity;
    if (raw === '-Infinity') return -Infinity;
    return raw;
}

/** "Anything but a finite number > 0 is off" (watchdogTimeout, workerExecutionTimeout). */
export function positiveTimeout(raw: Raw | undefined): number {
    const value = rawValue(raw);
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** callWithTimeout(): "0 (or any value that is not > 0) disables it, and so does Infinity"; call() waits 30 s. */
export function callTimeout(raw: Raw | undefined, explicit: boolean): number {
    if (!explicit) return 30000;
    const value = rawValue(raw);
    return typeof value === 'number' && value > 0 && value !== Infinity ? value : Infinity;
}

const INERT_EXTENSIONS = ['txt', 'json', 'css', 'png'];
export function isInertPath(path: string): boolean {
    return INERT_EXTENSIONS.includes(path.split('.').pop() ?? '');
}

const isSwitch = (raw: Raw) => typeof raw === 'boolean';
const isDelay = (raw: Raw | undefined) => raw === undefined || rawValue(raw) === 0 || positiveTimeout(raw) > 0;
/**
 * The smallest `watchdogTimeout` start() takes besides 0 (docs/API.md, Configuration, `WATCHDOG_MIN_TIMEOUT_MS`; S70):
 * a smaller one is refused. Written out here, as the rest of the oracle is.
 */
export const WATCHDOG_MINIMUM_MS = 1000;
const isWatchdog = (raw: Raw | undefined) => isDelay(raw) && (positiveTimeout(raw) === 0 || positiveTimeout(raw) >= WATCHDOG_MINIMUM_MS);

/**
 * Whether start() throws for the descriptor, as docs/API.md says (start(app, grants), Configuration): every value of
 * the wrong type or shape is refused before anything is stored, and so is a mode the build does not know, an `entry`
 * that names no file of the app's, and an argument that is not an object or cannot be copied. Written out here, not
 * imported, so the model stays an oracle independent of src/. What needs a parse of guest text (an entry that calls
 * import()) is not start()'s to decide: the build refuses it (strict mode), or its worker finds it (sealed mode).
 * Sealed mode's own: `scriptUnsafe: true` (BD6:ISO-1) and the fetch bridge are refused, and `workerExecutionTimeout` is
 * not read. Every descriptor that is not `valid` is refused in every mode: an argument no build takes, or on the default
 * build a mode or an option it does not have.
 */
export function startRefused(desc: ConfigDesc): boolean {
    if (desc.kind !== 'valid') return true;
    if (!isSwitch(desc.scriptUnsafe) || !isSwitch(desc.guestWrites)) return true;
    if (!isWatchdog(desc.watchdog)) return true;
    if (desc.mode !== 'cooperative' && desc.mode !== 'sealed' && !isDelay(desc.execTimeout)) return true; // cooperative and sealed mode ignore it
    if (desc.limits === 'bogus') return true;
    if (desc.mode === 'sealed' && (desc.scriptUnsafe === true || desc.fetch)) return true;
    return strictView(desc.mode) && desc.entry === 'missing.js';
}

// ---- the model -------------------------------------------------------------------------------------------------

export interface Env {
    id: number;
    mode: Mode;
    agent: boolean; // act() is exposed in the guest
    bootstrap: boolean; // calls can be answered at all
    ready: boolean;
    startedAt: number;
    busy: boolean; // a guest step blocked its event loop
    execBusy: boolean; // an execute() blocked it
    entryBad: boolean;
    guestWrites: boolean;
    tinyBytes: boolean;
    fewCalls: boolean;
    fetch: boolean;
    watchdog: number;
    execTimeout: number;
    built: Record<string, string>; // the guest's own view less its pending changes: the files this build delivered, with its committed changes
    checking: boolean; // a served build that waits for the check of its file (the registration had no answer when it started)
    answersAtStart: number; // how many times the check had answered when it started
    importEntry: boolean; // sealed mode: its entry calls import(), which its worker's prelude finds
}

/** The served file a run has, where the strict view is sealed mode's (the runner's `servedFile`): its check's finding, or null. */
export interface ServedFile {
    readonly finding: string | null;
}

export type Pending = { change: 'write'; text: string } | { change: 'remove' };

export interface CallRecord {
    id: number;
    method: string;
    spec: GuestSpec;
    timeout: number;
    t0: number;
    gen0: number;
    envId: number | null;
    // decided at call time
    immediate: string | null; // the one outcome allowed (TERMINATED, INVALID_CALL, ARGS_NOT_TRANSFERABLE)
    agent: boolean;
    bootstrap: boolean;
    concurrentPath: boolean; // another write to the same path was in flight
    announcedBefore: number;
    settled: boolean;
    applied: 0 | 1 | 'uncertain' | null; // a guest write's change, applied at its fileswritten
}

export interface Observation {
    type: string;
    detail: any;
    depth: number; // operation frames open when it was dispatched (0: from a task)
    inDom: boolean; // inside the embedder's appendChild()/remove()
    state: string; // el.state inside the first listener
    frozen: boolean; // deeply frozen
    now: number;
    listed?: { path: string; change: string }[]; // listGuestWrites() at a fileswritten
}

export interface Frame {
    cmd: Cmd;
    expected: { type: string; reason?: string; paths?: string[] }[];
    gen0: number;
    expectThrow: string | null; // the error code the call must throw
    expectWarn: boolean;
    callId?: number;
    getterMustNotRun?: boolean;
    getterRan?: boolean;
    executed?: { accepted: boolean; id: number };
}

export interface Settlement {
    status: 'resolved' | 'rejected';
    value?: unknown;
    code?: unknown;
}

export class Divergence extends Error {}

export const OPS = ['insert', 'remove', 'foreign', 'start', 'reset', 'terminate', 'call', 'callWithTimeout', 'execute', 'listWrites', 'commit', 'guest'] as const;
export const STATES: State[] = ['idle', 'loading', 'ready', 'terminated'];

/** The operation a command counts as for coverage. */
export function opName(cmd: Cmd): string {
    if (cmd.op === 'call') {
        if (cmd.method === 'act' && cmd.spec.k !== 'mark') return 'guest';
        return cmd.timeout !== undefined ? 'callWithTimeout' : 'call';
    }
    return cmd.op;
}

export class LifecycleModel {
    where: Where = 'none';
    doc: 'own' | 'foreign' = 'own'; // the document the element belongs to: its adoption into another ends its environment
    state: State = 'idle';
    started = false; // a start() succeeded: the element has its app, for the rest of its life
    cfg: ConfigDesc | null = null; // null: no app (the defaults: sealed mode, which the model reads as strict, no html)
    files: Record<string, string> = {};
    gen = 0;
    env: Env | null = null;
    nextEnv = 1;
    pendingTermination: { reason: string; gen: number } | null = null;
    dispatching: string[] = []; // the 'terminated' reasons being dispatched, innermost last
    writes: Map<string, Pending> | null = null; // the current overlay's pending list (kept after a termination)
    writesEnv: Env | null = null;
    announced = new Map<string, number>(); // fileswritten per path, for the overlay
    hostMethods = new Map<string, 'echo' | 'throw'>();
    calls = new Map<number, CallRecord>();
    nextCall = 1;
    mustNotRun = new Set<string>(); // "[env:N] mark id" lines that must never appear (R5:L-1)
    marksSeen = new Set<string>();
    frames: Frame[] = [];
    coverage = new Set<string>();
    readonly mode: Mode;
    // The served file of the run (null: the strict view is a srcdoc document), how many times its check answered, and
    // whether an answer is kept for the registration.
    servedFile: ServedFile | null = null;
    fileAnswers = 0;
    fileKept = false;
    // The finding every strict build's start-up gives in this run (the runner's `startup`), or null where it holds.
    startupFinding: string | null = null;

    constructor(mode: Mode) {
        this.mode = mode;
    }

    fail(message: string): never {
        throw new Divergence(message);
    }

    // ---- derived values

    get modeNow(): Mode {
        const cfg = this.cfg;
        return cfg && cfg.kind === 'valid' ? cfg.mode : 'strict';
    }

    get scriptUnsafe(): boolean {
        const cfg = this.cfg;
        return !!cfg && cfg.kind === 'valid' && cfg.scriptUnsafe === true;
    }

    /** The default build (ADR-009), whose one mode is sealed mode: a sealed sequence runs there, the others on the network build. */
    get defaultBuild(): boolean {
        return this.mode === 'sealed';
    }

    // The text of the strict or sealed entry as the files hold it now (a commit can replace or remove it), or undefined.
    private get entryText(): string | undefined {
        const cfg = this.cfg;
        if (!cfg || cfg.kind !== 'valid' || !strictView(cfg.mode) || !cfg.entry) return undefined;
        return this.files[cfg.entry];
    }

    // The refusals of a build the element decides from the app as it stands (API.md, `entry`): an entry the files do not
    // hold (a committed removal), and in strict mode an entry whose text calls import() (a committed write can make it
    // one); sealed mode's worker finds that one instead (newEnv, `importEntry`).
    private buildRefusal(): string | null {
        const cfg = this.cfg;
        if (!cfg || cfg.kind !== 'valid' || !strictView(cfg.mode)) return null;
        return this.entryRefusal(cfg.entry, cfg.mode) ?? this.keptFinding();
    }

    private entryRefusal(entry: string | undefined, mode: Mode): string | null {
        if (!entry) return null;
        const text = this.entryText;
        if (text === undefined || !entry.endsWith('.js')) return ENTRY_NOT_REGISTERED_REASON;
        if (text === IMPORT_ENTRY_TEXT && mode === 'strict') return ENTRY_IMPORT_REASON;
        return null;
    }

    // a finding of the check the registration kept refuses every build of the served file, after the entry's own refusals
    private keptFinding(): string | null {
        return this.fileKept && this.servedFile !== null ? this.servedFile.finding : null;
    }

    /** The check of the served file answered (the runner's fake request): `kept`, an answer the registration keeps. */
    fileAnswered(kept: boolean) {
        this.fileAnswers++;
        if (kept) this.fileKept = true;
        this.coverage.add(`file-answered|${kept ? 'kept' : 'unanswered'}`);
    }

    private newEnv(now: number): Env {
        const cfg = this.cfg;
        const valid = cfg && cfg.kind === 'valid' ? cfg : null;
        const mode = valid ? valid.mode : 'strict';
        const html = valid ? valid.html : 'none';
        const entry = this.entryText;
        return {
            id: this.nextEnv++,
            mode,
            agent: strictView(mode) ? entry === AGENT_TEXT : mode === 'cooperative' ? html === 'agent' && !valid?.noScripts : false,
            bootstrap: !(mode === 'cooperative' && valid?.noScripts),
            ready: false,
            startedAt: now,
            busy: false,
            execBusy: false,
            entryBad: entry === BAD_ENTRY_TEXT,
            guestWrites: !!valid && valid.guestWrites === true,
            tinyBytes: !!valid && valid.limits === 'tinyBytes',
            fewCalls: !!valid && valid.limits === 'fewCalls',
            fetch: !!valid && valid.fetch,
            watchdog: valid ? positiveTimeout(valid.watchdog) : 0,
            execTimeout: valid && (mode === 'strict' || mode === 'worker') ? positiveTimeout(valid.execTimeout) : 0,
            built: { ...this.files },
            checking: this.servedFile !== null && strictView(mode) && !this.fileKept,
            answersAtStart: this.fileAnswers,
            importEntry: mode === 'sealed' && entry === IMPORT_ENTRY_TEXT,
        };
    }

    // ---- the element's internal steps (host.ts: _teardown, initialize, stop, _terminate)

    private teardown() {
        this.gen++;
        this.pendingTermination = null;
        this.env = null;
    }

    private discardWrites() {
        this.writes = null;
        this.writesEnv = null;
        this.announced = new Map();
    }

    // A build, of an element that has its app: one with no app builds nothing and stays as it is (design 01, the
    // lifecycle), so reset() and insertion change nothing there.
    private initialize(now: number) {
        if (!this.started) return;
        const buildWithin = this.dispatching.length ? this.dispatching[this.dispatching.length - 1]! : null;
        this.teardown();
        this.discardWrites();
        if (this.where !== 'own') {
            this.state = 'idle';
            return;
        }
        this.state = 'loading';
        const refusal = this.buildRefusal();
        if (refusal !== null) {
            this.state = 'terminated';
            if (refusal !== buildWithin) this.pendingTermination = { reason: refusal, gen: this.gen };
            return;
        }
        this.env = this.newEnv(now);
        if (this.env.guestWrites) {
            this.writes = new Map();
            this.writesEnv = this.env;
        }
    }

    // Leaving the document ends the environment, into `idle`. A terminated element has none and stays `terminated`,
    // its build's event still to come if it is (S107: a termination holds until reset()); only its pending writes go.
    private stop() {
        this.discardWrites();
        if (this.state === 'terminated') return;
        this.teardown();
        this.state = 'idle';
    }

    private terminate(reason: string, frame: Frame | null) {
        // an element with no app has no environment to end: it stays idle, and dispatches nothing
        if (this.state === 'terminated' || !this.started) return;
        this.teardown(); // the overlay's writes stay listable and committable until the next build
        this.state = 'terminated';
        if (frame) frame.expected.push({ type: 'terminated', reason });
    }

    // ---- operations: begin() applies the transition before the runner performs it, end() checks what happened

    // An undecided path (interleaved guest requests) takes what listGuestWrites() shows, the truth (API.md, Guest writes);
    // it stays undecided while a request is in flight there, except for a commit, which acts on the list as it is now.
    sync(listed: { path: string; change: string; text?: string }[], force = false) {
        const writes = this.writes;
        if (!writes) return;
        for (const path of [...this.uncertain]) {
            const busy = [...this.calls.values()].some(call => !call.settled && (call.spec.k === 'write' || call.spec.k === 'remove') && (call.spec as { path: string }).path === path);
            if (busy && !force) continue;
            const entry = listed.find(candidate => candidate.path === path);
            if (!entry) writes.delete(path);
            else writes.set(path, entry.change === 'write' ? { change: 'write', text: entry.text ?? '' } : { change: 'remove' });
            if (!busy) this.uncertain.delete(path);
        }
    }

    begin(cmd: Cmd, now: number, seen?: { listed: { path: string; change: string; text?: string }[] }): Frame {
        const frame: Frame = { cmd, expected: [], gen0: this.gen, expectThrow: null, expectWarn: false };
        this.coverage.add(`${opName(cmd)}|${this.state}|${this.mode}`);
        if (cmd.op === 'foreign' || (cmd.op === 'remove' && this.where !== 'none') || cmd.op === 'insert') this.coverage.add(`${opName(cmd)}|where:${this.where}|${this.mode}`);
        this.frames.push(frame);
        switch (cmd.op) {
            case 'insert': {
                // a move, and an adoption back from another document, are disconnected (stop), then connected (a build,
                // of an element that has its app and is not terminated: a terminated one stays so until reset(), S107)
                const moved = this.where !== 'none' || this.doc !== 'own';
                this.where = 'own';
                this.doc = 'own';
                if (moved && (!this.started || this.state === 'terminated')) this.stop();
                if (this.state === 'terminated') break;
                this.initialize(now);
                break;
            }
            case 'remove':
                if (this.where === 'none') break; // remove() of a detached element does nothing
                this.where = 'none';
                this.stop();
                break;
            case 'foreign':
                if (this.where !== 'foreign') frame.expectWarn = false; // warned once per element: not checked
                this.where = 'foreign';
                this.doc = 'foreign';
                this.stop();
                break;
            case 'start':
                // a second start() throws, whatever the state, and so does one whose app or grants are unusable: neither
                // changes anything
                if (this.started) {
                    this.coverage.add(`start-again|${this.state}|${this.mode}`);
                    frame.expectThrow = 'TypeError';
                    break;
                }
                if (startRefused(cmd.cfg)) {
                    this.coverage.add(`start-refused|${this.state}|${this.mode}`);
                    frame.expectThrow = 'TypeError';
                    break;
                }
                this.started = true;
                this.cfg = cmd.cfg;
                this.files = { ...START_FILES };
                if (cmd.methods) this.hostMethods.set('hostEcho', cmd.methods);
                this.initialize(now);
                break;
            case 'reset':
                this.initialize(now);
                break;
            case 'terminate': {
                const raw = cmd.reason;
                const reason = typeof raw === 'string' && raw.trim() !== '' ? raw : DEFAULT_TERMINATE_REASON;
                this.terminate(reason, frame);
                break;
            }
            case 'call':
                this.beginCall(cmd, frame, now);
                break;
            case 'execute': {
                // the default build's element has no execute() (network-host.ts installs it): the call is a TypeError,
                // and nothing runs
                if (this.defaultBuild) {
                    frame.executed = { accepted: false, id: this.nextCall++ };
                    frame.expectThrow = 'TypeError';
                    break;
                }
                const accepted = cmd.code !== 'nonstring' && this.scriptUnsafe && (this.state === 'loading' || this.state === 'ready');
                frame.executed = { accepted, id: this.nextCall++ };
                frame.expectWarn = !accepted;
                if (accepted && this.env) {
                    if (cmd.code === 'agent') this.env.agent = this.env.bootstrap;
                    if (cmd.code === 'busy') this.env.execBusy = this.env.busy = true;
                }
                break;
            }
            case 'commit':
                if (seen) this.sync(seen.listed, true);
                this.beginCommit(cmd, frame);
                break;
            case 'listWrites':
            case 'wait':
            case 'settle':
                break;
        }
        return frame;
    }

    private beginCall(cmd: Extract<Cmd, { op: 'call' }>, frame: Frame, now: number) {
        const env = this.env;
        const record: CallRecord = {
            id: this.nextCall++,
            method: cmd.method,
            spec: cmd.spec,
            timeout: callTimeout(cmd.timeout, cmd.timeout !== undefined),
            t0: now,
            gen0: this.gen,
            envId: env?.id ?? null,
            immediate: null,
            agent: !!env?.agent,
            bootstrap: !!env?.bootstrap,
            concurrentPath: false,
            announcedBefore: 0,
            settled: false,
            applied: null,
        };
        frame.callId = record.id;
        if (this.state === 'idle' || this.state === 'terminated') {
            record.immediate = 'TERMINATED';
            frame.getterMustNotRun = true; // refused before its arguments are read
        } else if (cmd.method === 'long') {
            record.immediate = 'INVALID_CALL';
        } else if (cmd.arg === 'function' || cmd.arg === 'error' || cmd.arg === 'getterThrow') {
            record.immediate = 'ARGS_NOT_TRANSFERABLE';
        }
        const spec = cmd.spec;
        if ((spec.k === 'write' || spec.k === 'remove') && record.immediate === null) {
            for (const other of this.calls.values()) {
                if (other.settled || (other.spec.k !== 'write' && other.spec.k !== 'remove') || (other.spec as { path: string }).path !== spec.path) continue;
                other.concurrentPath = record.concurrentPath = true; // their announcements interleave: neither counts its own
            }
            record.announcedBefore = this.announced.get(spec.path) ?? 0;
        }
        if (spec.k === 'busy' && env && record.immediate === null && cmd.method === 'act') env.busy = true;
        this.calls.set(record.id, record);
    }

    private beginCommit(cmd: Extract<Cmd, { op: 'commit' }>, frame: Frame) {
        const writes = this.writes;
        if (!writes) return; // no overlay: nothing to commit, no throw
        const chosen = [...new Set(cmd.paths)].filter(path => writes.has(path));
        if (!cmd.code && chosen.some(path => writes.get(path)!.change === 'write' && !isInertPath(path))) {
            frame.expectThrow = 'FILES_NOT_ALLOWED';
            return;
        }
        const changed: string[] = [];
        for (const path of chosen) {
            const change = writes.get(path)!;
            writes.delete(path);
            this.settleInGuestView(path, change);
            if (change.change === 'write') {
                if (this.files[path] !== change.text) changed.push(path);
                this.files[path] = change.text;
            } else if (path in this.files) {
                delete this.files[path];
                changed.push(path);
            }
        }
        if (changed.length) frame.expected.push({ type: 'fileschanged', paths: changed });
    }

    // A committed change leaves the pending list but not the guest's view: the guest made it and still sees it, so it
    // moves into what the writing environment holds as built (a later removal there is checked against it).
    private settleInGuestView(path: string, change: Pending) {
        const env = this.writesEnv;
        if (!env) return;
        if (change.change === 'write') {
            env.built[path] = change.text;
            return;
        }
        delete env.built[path];
    }

    /** After the runner performed the command: what it threw, how many warnings, the element's state. */
    end(frame: Frame, observed: { threw: string | null; warned: number; state: string; listed?: { path: string; change: string; text?: string }[] }) {
        this.frames.pop();
        const cmd = frame.cmd;
        const what = `${cmd.op}`;
        if (frame.expected.length) this.fail(`${what}: expected ${JSON.stringify(frame.expected)} synchronously, not dispatched`);
        if ((observed.threw ?? null) !== frame.expectThrow) this.fail(`${what}: threw ${observed.threw}, expected ${frame.expectThrow}`);
        if (frame.expectWarn && observed.warned < 1) this.fail(`${what}: expected a console warning`);
        if (cmd.op === 'call') {
            const record = this.calls.get(frame.callId!)!;
            if (frame.getterMustNotRun && frame.getterRan) this.fail('call: a getter in the arguments ran while there was no environment');
            // a getter that tore the environment down: the call is TERMINATED (R3:L-2)
            if (record.immediate === null && this.gen !== frame.gen0) record.immediate = 'TERMINATED';
        }
        if (observed.state !== this.state) this.fail(`${what}: state ${observed.state}, the model says ${this.state}`);
        if (cmd.op === 'listWrites' && observed.listed) {
            this.sync(observed.listed);
            this.checkListed(observed.listed);
        }
    }

    private checkListed(listed: { path: string; change: string; text?: string }[]) {
        const busy = new Set([...this.calls.values()].filter(call => !call.settled && (call.spec.k === 'write' || call.spec.k === 'remove')).map(call => (call.spec as { path: string }).path));
        const expected = this.writes ?? new Map<string, Pending>();
        const paths = new Set([...expected.keys(), ...listed.map(entry => entry.path)]);
        for (const path of paths) {
            if (busy.has(path) || this.uncertain.has(path)) continue;
            const got = listed.find(entry => entry.path === path);
            const want = expected.get(path);
            const gotKey = got ? `${got.change}:${got.text ?? ''}` : 'none';
            const wantKey = want ? `${want.change}:${want.change === 'write' ? want.text : ''}` : 'none';
            if (gotKey !== wantKey) this.fail(`listGuestWrites(): ${path} is ${gotKey}, the model says ${wantKey}`);
        }
    }

    // paths whose listing the documentation does not decide (a removal of a written path the files hold since a commit)
    uncertain = new Set<string>();

    // ---- observations

    /** An event, seen by the runner's first listener. */
    event(ev: Observation) {
        if (!ev.frozen && ev.detail !== null && ev.detail !== undefined) this.fail(`${ev.type}: its detail is not frozen`);
        const top = this.frames[this.frames.length - 1];
        const expected = top?.expected[0];
        switch (ev.type) {
            case 'ready': {
                if (ev.inDom) this.fail('ready dispatched inside a DOM operation (appendChild/remove)');
                if (ev.depth > 0) this.fail(`ready dispatched synchronously inside ${top?.cmd.op}`);
                if (this.state !== 'loading' || !this.env || this.env.ready) this.fail(`ready while the model is ${this.state}${this.env?.ready ? ' (already ready)' : ''}`);
                if (ev.state !== 'ready') this.fail(`state is ${ev.state} at ready`);
                if (this.env.checking && this.fileAnswers === this.env.answersAtStart) this.fail('ready before the check of the served file answered');
                if (this.startupFinding !== null && strictView(this.env.mode)) this.fail(`ready though the start-up gave a finding: ${this.startupFinding}`);
                if (this.env.importEntry) this.fail('ready though the sealed entry calls import(), which its worker finds before the build is ready');
                this.env.ready = true;
                this.state = 'ready';
                this.coverage.add(`event:ready|${this.mode}`);
                return;
            }
            case 'terminated': {
                const reason = ev.detail?.reason;
                if (ev.state !== 'terminated') this.fail(`state is ${ev.state} at terminated`);
                if (expected && expected.type === 'terminated' && ev.depth > 0) {
                    if (reason !== expected.reason) this.fail(`terminated with "${reason}", expected "${expected.reason}"`);
                    top!.expected.shift();
                } else if (ev.depth === 0 && this.pendingTermination && this.pendingTermination.reason === reason && this.state === 'terminated') {
                    this.pendingTermination = null;
                    this.coverage.add(`event:terminated-refusal|${this.mode}`);
                } else if (ev.depth === 0 && this.autonomousAllowed(reason, ev.now)) {
                    this.teardown();
                    this.state = 'terminated';
                    this.coverage.add(`event:terminated-self|${this.mode}`);
                } else {
                    this.fail(`unexpected terminated "${reason}" (model: ${this.state}, pending ${JSON.stringify(this.pendingTermination)}, dispatching ${JSON.stringify(this.dispatching)}, depth ${ev.depth})`);
                }
                this.dispatching.push(reason);
                return;
            }
            case 'fileschanged': {
                if (!expected || expected.type !== 'fileschanged') this.fail(`unexpected fileschanged ${JSON.stringify(ev.detail)}`);
                const got = [...ev.detail.paths].sort().join(',');
                const want = [...expected.paths!].sort().join(',');
                if (got !== want) this.fail(`fileschanged ${got}, expected ${want}`);
                top!.expected.shift();
                return;
            }
            case 'sandbox-log':
                this.logLine(ev);
                return;
            case 'fileswritten': {
                const env = this.env;
                if (!env || !env.guestWrites || (this.state !== 'ready' && this.state !== 'loading')) this.fail(`fileswritten ${JSON.stringify(ev.detail)} with no environment that records writes`);
                if (env.tinyBytes) this.fail('fileswritten under a byte budget below the smallest call: every guest write is ARGS_NOT_TRANSFERABLE');
                const paths: string[] = ev.detail.paths;
                if (paths.length !== 1) this.fail(`fileswritten names ${paths.length} paths`);
                this.announced.set(paths[0]!, (this.announced.get(paths[0]!) ?? 0) + 1);
                this.announce(paths[0]!, env);
                this.coverage.add(`event:fileswritten|${this.mode}`);
                return;
            }
            case 'fetch': {
                const url: string = ev.detail?.url ?? '';
                const match = /[?&]env=(\d+)/.exec(url);
                // API.md (FetchRecord): after its teardown an environment's records are `aborted`, and they can arrive
                // after the call that tore it down; any other outcome belongs to the current environment. LM-1 (an `ok`
                // record of an environment a `fetch` listener has torn down) diverges here: fetch-bridge.ts's one record()
                // makes every record after abortAll() `aborted`.
                if (this.defaultBuild) this.fail(`a fetch record in sealed mode, which has no network: ${url} (${ev.detail?.outcome})`);
                if (ev.detail?.outcome === 'aborted') return;
                if (!this.env || !match || Number(match[1]) !== this.env.id) this.fail(`fetch record ${url} (${ev.detail?.outcome}) does not belong to the current environment ${this.env?.id}`);
                this.coverage.add(`event:fetch|${this.mode}`);
                return;
            }
        }
    }

    /** After the last listener of an event (the runner's closing listener). */
    eventEnd(type: string) {
        if (type === 'terminated') this.dispatching.pop();
    }

    private autonomousAllowed(reason: string, now: number): boolean {
        const env = this.env;
        if (!env || (this.state !== 'loading' && this.state !== 'ready')) return false;
        if (reason === WATCHDOG_REASON) return env.watchdog > 0 && env.busy;
        if (reason === EXECUTION_TIMEOUT_REASON) return env.execTimeout > 0 && env.execBusy;
        if (reason === ENTRY_FAILED_REASON) return env.entryBad;
        if (reason === ENTRY_IMPORT_REASON && env.importEntry) {
            if (this.state === 'loading') this.coverage.add('event:terminated-entry-import|sealed');
            return this.state === 'loading';
        }
        if (this.startupFinding !== null && reason === this.startupFinding && strictView(env.mode)) {
            if (this.state === 'loading') this.coverage.add('event:terminated-startup');
            return this.state === 'loading';
        }
        if (LOAD_TIMEOUT_REASONS.includes(reason)) return this.state === 'loading' && now - env.startedAt >= LOAD_TIMEOUT_MS - 100;
        if (this.servedFile !== null && strictView(env.mode)) return this.servedAllowed(reason, env, now);
        return false;
    }

    // A served build's own terminations: the check's finding, only for a build that waited for an answer that has come
    // (from the task that delivered it); "the document did not answer" at the load deadline.
    private servedAllowed(reason: string, env: Env, now: number): boolean {
        if (reason === this.servedFile!.finding) {
            const allowed = this.state === 'loading' && env.checking && this.fileAnswers > env.answersAtStart;
            if (allowed) this.coverage.add('event:terminated-finding');
            return allowed;
        }
        if (reason === DOCUMENT_SILENT_REASON) return this.state === 'loading' && now - env.startedAt >= LOAD_TIMEOUT_MS - 100;
        return false;
    }

    private logLine(ev: Observation) {
        const detail = ev.detail;
        const text = (detail.args as unknown[]).map(String).join(' ');
        if (detail.source === 'host') {
            const env = this.env;
            if (/^\[Sandbox\] the guest logged more than \d+ lines in one second/.test(text)) return;
            if (text === 'Execution Timeout' && env && env.execTimeout > 0 && env.execBusy) return;
            if (text.startsWith('[Sandbox] the guest entry failed to start') && env?.entryBad) return;
            // The view's first overrun (backlog S72): wall time, so a loaded machine can reach it with the generator's
            // small views; it changes no state, and is allowed in any standing strict or sealed environment. The second,
            // which ends the sandbox, stays a divergence (autonomousAllowed).
            if (/^\[Sandbox\] the view spent more than \d+ ms on one operation; a second such operation within \d+ minutes ends the sandbox\.$/.test(text) && env && strictView(this.mode) && (this.state === 'loading' || this.state === 'ready')) return;
            this.fail(`host line not allowed here: ${text.slice(0, 200)}`);
        }
        if (!this.env || (this.state !== 'loading' && this.state !== 'ready')) this.fail(`guest line with no standing environment: ${text.slice(0, 200)}`);
        const tag = /^\[env:(\d+)\] (mark|exec) (\d+)/.exec(text);
        const any = /^\[env:(\d+)\]/.exec(text);
        if (any && Number(any[1]) !== this.env.id) this.fail(`a line of environment ${any[1]} reached environment ${this.env.id}: ${text.slice(0, 120)}`);
        if (tag) {
            const key = `${tag[1]}:${tag[3]}`;
            if (this.mustNotRun.has(key)) this.fail(`call ${tag[3]} timed out before ready and ran anyway (review round 5, L-1)`);
            this.marksSeen.add(key);
        }
        this.coverage.add(`event:sandbox-log|${this.mode}`);
    }

    /** A call's promise settled (observed in its reaction). */
    settled(id: number, outcome: Settlement, now: number) {
        const record = this.calls.get(id);
        if (!record) this.fail(`settlement of unknown call ${id}`);
        if (record.settled) this.fail(`call ${id} settled twice`);
        record.settled = true;
        const code = outcome.status === 'rejected' ? String(outcome.code) : 'resolved';
        const where = `call ${id} (${record.method} ${JSON.stringify(record.spec)})`;
        if (record.immediate !== null) {
            if (code !== record.immediate) this.fail(`${where}: ${code}, expected ${record.immediate}`);
            return;
        }
        const torn = this.gen !== record.gen0;
        if (code === 'TERMINATED') {
            if (!torn) this.fail(`${where}: TERMINATED with its environment still standing`);
            return;
        }
        if (code === 'TIMEOUT') {
            if (now - record.t0 < record.timeout - 2) this.fail(`${where}: TIMEOUT after ${Math.round(now - record.t0)} ms, its timeout is ${record.timeout}`);
            const env = this.env;
            if (record.method === 'act' && record.spec.k === 'mark' && env && env.id === record.envId && !env.ready) this.mustNotRun.add(`${record.envId}:${id}`);
            return;
        }
        if (record.method === 'missing') {
            if (code !== 'UNKNOWN_METHOD') this.fail(`${where}: ${code}, expected UNKNOWN_METHOD`);
            return;
        }
        if (!record.bootstrap) this.fail(`${where}: ${code} from a guest with no bootstrap (only TIMEOUT or TERMINATED)`);
        if (code === 'UNKNOWN_METHOD') {
            if (record.agent) this.fail(`${where}: UNKNOWN_METHOD, but the agent was installed before the call`);
            return;
        }
        if (code === 'HANDLER_ERROR') {
            if (record.spec.k !== 'throw') this.fail(`${where}: HANDLER_ERROR`);
            return;
        }
        if (code !== 'resolved') this.fail(`${where}: ${code}`);
        if (record.spec.k === 'throw') this.fail(`${where}: resolved, the guest's handler throws`);
        this.checkResult(record, outcome.value, where);
    }

    private envOf(record: CallRecord): Env | null {
        if (this.env && this.env.id === record.envId) return this.env;
        if (this.writesEnv && this.writesEnv.id === record.envId) return this.writesEnv;
        return null;
    }

    private checkResult(record: CallRecord, value: unknown, where: string) {
        const env = this.envOf(record);
        const spec = record.spec;
        if (spec.k === 'mark' && value !== record.id) this.fail(`${where}: answered ${JSON.stringify(value)}`);
        if (!env) return;
        // sealed mode has no network: sandboxFetch() refuses in the guest, with the code the host would give
        if (spec.k === 'fetch' && env.mode === 'sealed' && value !== 'code:FETCH_NOT_ALLOWED') this.fail(`${where}: sandboxFetch() in sealed mode answered ${String(value)}, expected FETCH_NOT_ALLOWED`);
        if (spec.k === 'callHost') {
            const allowed = env.tinyBytes
                ? ['code:ARGS_NOT_TRANSFERABLE']
                : [...(env.fewCalls ? ['code:BUSY'] : []), this.hostMethods.get('hostEcho') === 'echo' ? `echo:${env.id}` : this.hostMethods.get('hostEcho') === 'throw' ? 'code:HANDLER_ERROR' : 'code:UNKNOWN_METHOD'];
            if (!allowed.includes(String(value))) this.fail(`${where}: the guest's call to the host got ${String(value)}, expected one of ${allowed}`);
            if (env.tinyBytes && value !== 'code:ARGS_NOT_TRANSFERABLE') this.fail(`${where}: a guest call under a byte budget below one call got ${String(value)}, expected ARGS_NOT_TRANSFERABLE`);
            this.coverage.add(`guest-call:${String(value).split(':')[0] === 'code' ? String(value) : 'ok'}|${this.mode}`);
        }
        if (spec.k === 'write' || spec.k === 'remove') this.checkWrite(record, env, String(value), where);
    }

    // What a guest write or removal changes in the pending list, as the documentation says: `delta` is 1 when what
    // listGuestWrites() shows at the path changes (one fileswritten), 0 when nothing listed changes; 'notFound' when the
    // guest's own files do not hold the path (sandboxFiles answers NOT_FOUND itself); 'uncertain' when it is not documented.
    private classify(spec: { k: 'write' | 'remove'; path: string; text?: string }, env: Env, writes: Map<string, Pending>): { delta: 0 | 1 | 'notFound' | 'uncertain'; next: Pending | null } {
        const before = writes.get(spec.path);
        if (spec.k === 'write') return { delta: before && before.change === 'write' && before.text === spec.text ? 0 : 1, next: { change: 'write', text: spec.text! } };
        const guestHas = before ? before.change === 'write' : spec.path in env.built;
        if (!guestHas) return { delta: 'notFound', next: before ?? null };
        if (before && before.change === 'write') {
            if (spec.path in this.files) return { delta: 'uncertain', next: null }; // written, and the files hold it since a commit
            return { delta: 1, next: null }; // a withdrawn write: announced, nothing listed
        }
        if (spec.path in this.files) return { delta: 1, next: { change: 'remove' } };
        return { delta: 0, next: null }; // a file the host unregistered since the build: listed nowhere, announced nowhere
    }

    private apply(path: string, next: Pending | null, writes: Map<string, Pending>) {
        if (next) writes.set(path, next);
        else writes.delete(path);
    }

    // A fileswritten: the element records a change before it announces it, and the guest's answer comes after, so the
    // change is the one of the write in flight at that path (a listener may end the environment before any answer).
    private announce(path: string, env: Env) {
        const writes = this.writes;
        const inFlight = [...this.calls.values()].filter(call => !call.settled && call.envId === env.id && (call.spec.k === 'write' || call.spec.k === 'remove') && (call.spec as { path: string }).path === path);
        if (inFlight.length === 0) this.fail(`fileswritten for ${path} with no guest write in flight there`);
        if (!writes || this.writesEnv !== env) return;
        if (inFlight.length > 1 || this.uncertain.has(path)) {
            // interleaved requests at one path: which one this announces is not observable, and the guest checks a removal
            // against its own view, which changes only when the element's answer arrives (API.md, Guest writes)
            for (const call of inFlight) if (call.applied === null) call.applied = 'uncertain';
            this.uncertain.add(path);
            return;
        }
        const call = inFlight[0]!;
        if (call.applied !== null) this.fail(`a second fileswritten for ${path} for one request (${JSON.stringify(call.spec)})`);
        const { delta, next } = this.classify(call.spec as { k: 'write' | 'remove'; path: string; text?: string }, env, writes);
        if (delta === 0 || delta === 'notFound') this.fail(`fileswritten for ${path}, but ${JSON.stringify(call.spec)} changes nothing listed (${delta})`);
        if (delta === 'uncertain') this.uncertain.add(path);
        this.apply(path, next, writes);
        call.applied = delta;
        this.coverage.add(`write:${call.spec.k}-announced|${this.mode}`);
    }

    private checkWrite(record: CallRecord, env: Env, value: string, where: string) {
        const spec = record.spec as { k: 'write' | 'remove'; path: string; text?: string };
        if (!env.guestWrites) {
            if (value !== 'code:FILES_NOT_ALLOWED' && !(spec.k === 'remove' && value === 'code:NOT_FOUND')) this.fail(`${where}: ${value} with guestWrites off, expected FILES_NOT_ALLOWED`);
            return;
        }
        if (env.tinyBytes) {
            if (value !== 'code:ARGS_NOT_TRANSFERABLE' && value !== 'code:NOT_FOUND') this.fail(`${where}: ${value} under a byte budget below one call, expected ARGS_NOT_TRANSFERABLE`);
            return;
        }
        if (record.concurrentPath || record.applied === 'uncertain') {
            const allowed = ['ok', 'code:NOT_FOUND', ...(env.fewCalls ? ['code:BUSY', 'code:FILES_BUSY'] : [])];
            if (!allowed.includes(value)) this.fail(`${where}: ${value}`);
            this.uncertain.add(spec.path);
            return;
        }
        if (record.applied !== null) {
            if (value !== 'ok') this.fail(`${where}: ${value}, after its change was announced`);
            return;
        }
        if (value === 'code:BUSY' || value === 'code:FILES_BUSY') {
            if (!env.fewCalls) this.fail(`${where}: ${value} within the budget`);
            return;
        }
        const writes = this.writes;
        if (!writes || this.writesEnv !== env || this.uncertain.has(spec.path)) return;
        const { delta, next } = this.classify(spec, env, writes);
        if (delta === 'notFound') {
            if (value !== 'code:NOT_FOUND') this.fail(`${where}: ${value}, expected NOT_FOUND (the guest's files do not hold it)`);
            return;
        }
        if (value !== 'ok') this.fail(`${where}: ${value}`);
        if (delta === 1 && !record.concurrentPath) this.fail(`${where}: a change of what listGuestWrites() shows at ${spec.path} was never announced`);
        if (delta === 'uncertain') this.uncertain.add(spec.path);
        this.apply(spec.path, next, writes);
        this.coverage.add(`write:${spec.k}-unannounced|${this.mode}`);
    }

    /** The end of a sequence, after the element was removed and every call had time to settle. */
    finish() {
        const open = [...this.calls.values()].filter(call => !call.settled);
        if (open.length) this.fail(`${open.length} call(s) never settled: ${open.map(call => call.id).join(', ')}`);
    }

    /** Whether nothing more is owed: no build loading, no build termination still to come. */
    get quiet(): boolean {
        return this.state !== 'loading' && this.pendingTermination === null;
    }
}
