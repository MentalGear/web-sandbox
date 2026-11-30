/**
 * The lifecycle of `<web-sandbox>` as one pure reducer (backlog S65; research 18, class L, design 3), and the
 * executor that applies its effects. Internal: src/index.ts does not export it.
 *
 * It is checked against the lifecycle reference model (test/model/lifecycle-model.ts) by test/model/reducer-runner.ts,
 * which runs `reduce` and `runEffects` against a fake host on thousands of generated sequences
 * (test/unit/lifecycle-reducer.test.ts), and on each class-L finding's trace.
 *
 * host.ts keeps the lifecycle state in this module's `LcState` (the element's `_lc`) and steps every input through this
 * executor (host.ts, the module-level `step`): every termination, terminate() and the element's own, each with the
 * generation it was armed in (`terminate{gen}`); the binding of the element's one app (start(): `start`); every build
 * (connect, start(), reset(): `connect`, `build`, and the build effect's `built` and `buildFailed`), the element's
 * removal and adoption (`disconnect`), the check of sealed mode's served file before its first frame (`fileChecked`;
 * design 03) and the load deadline (`loadDeadline`); and the completion of a build and
 * the `ready` gate (the frame's load, `frameLoad`; the guest's announcement, `announced`; the view's announcement,
 * `viewAnnounced`, its check-in, `viewReady`, and its worker's verdicts, `workerVerdicts`). The executor is the one writer of `_lc`, and makes the lifecycle's two events;
 * test/unit/lifecycle-reducer.test.ts holds host.ts to it by its source ("class L in host.ts").
 *
 * Class L's invariant (research 18): each transition is reachable by one path, guarded by one predicate; events are
 * dispatched only after the state has settled, never from inside the embedder's own call; queued work is released only
 * at the gate it waits for; an actor of an old environment cannot act. What carries each part here:
 * - one path, one predicate: every transition is a case of `reduce`, and nothing else computes a next state;
 * - the state settles first: `step` stores the reducer's state before the executor runs a single effect, and in every
 *   output the resource effects come before the dispatches (a listener finds the environment it is told about in place);
 * - one gate: `flush` is emitted by one function (`enterReady`), always together with `dispatch ready`, and `ready` is
 *   reached only from `loading` (R5:L-1: in strict mode the wrapper's load flushes nothing);
 * - an old environment cannot act: every input a platform callback, a timer or the build effect delivers carries the
 *   generation it was armed in, and `reduce` drops a stale one with no effect at all (AR:B4, by construction
 *   rather than by port identity and stopped timers); and the executor runs an output's effects only while the
 *   environment it was computed for stands, so it stops at the first effect after embedder code tore that environment
 *   down (AR:B5, R4:L-2: a listener's reset or terminate is never undone, at one comparison site; LM-2: embedder code that runs
 *   inside the element's own build, or inside its warning, and builds again).
 *
 * The inputs and the effects are declared as values (LC_INPUTS, LC_EFFECTS; S76): each input kind with where it comes
 * from, whether it carries a generation, and the states and modes it can arrive in. LcInput and Effect are derived from
 * them, `reduce` asserts the preconditions, the model runs check them (test/model/), and lifecycle-transitions.ts lists
 * from them the transitions `reduce` can make, which the docs' state diagram is drawn from.
 *
 * Where src/host.ts and the S65 plan disagree, this module follows host.ts (and README.md and docs/API.md), and says so
 * at the place: search for "Today's code".
 */
import type { SandboxState } from '../host';
import { hostLine, reasonText } from './reasons';
import { mintUncodedError } from './minted-errors';

/**
 * What a build reads besides the reducer's own state, asked of the host at the moment the build starts: whether the
 * element may build where it is (host.ts, buildsHere: in the defining realm's document, and connected; R2:L-1), the
 * refusal the config and the files give (an unknown mode, AR:A4; a strict entry that names no JavaScript file of the
 * files, R2:L-4; a cross-origin isolated host page; an entry that calls import()), and the facts of the build that its completion depends on: strict
 * mode (the view announces itself, then checks in on its port, VIEW_READY), whether the view is the served file
 * (sealed mode: design 03, which names what a silent file means), whether the build waits for the check of that file
 * before it frames it (`checksFile`: the registration has no answer kept, and the realm can make the request;
 * document-check.ts; absent, it does not), and whether the guest frame runs a bootstrap that announces its port (`allow-scripts` in
 * cooperative mode, always in worker mode; BR:CB1). A finding the registration kept is a refusal, in `blocked`.
 */
export interface BuildContext {
    buildsHere: boolean;
    blocked: string | null;
    strict: boolean;
    served: boolean;
    checksFile?: boolean;
    announces: boolean;
}

/** A line the element dispatches as 'sandbox-log' before it acts (the `notice` effect): one event per notice. */
export interface Notice {
    level: 'error' | 'warn';
    text: string;
    source: 'host' | 'guest'; // 'guest': the guest's own text, through the guest relay's rate limit (FR:F3)
}

/**
 * The progress of the standing build, from the build effect to the next teardown.
 */
export interface BuildProgress {
    readonly strict: boolean;
    readonly served: boolean;
    readonly announces: boolean;
    // The check of the served file (design 03): `none` for a build that does not wait for it; `pending` from the build's
    // start until it answers, while nothing is prepared or framed; `answered` once it let the build go on.
    readonly fileCheck: 'none' | 'pending' | 'answered';
    readonly frameLoaded: boolean; // the frame's one load arrived (the wrapper's, or the served file's)
    // the one announcement this build accepts arrived (a port, worker mode's refusal, or the view's announcement)
    readonly accepted: boolean;
    // Strict and sealed mode (design 03, "The start-up order", step 5): the view checked in on its port (VIEW_READY), and
    // its worker's start-up gates all held (WORKER_VERDICTS). The build is `ready` once both are true, never before.
    readonly checkedIn: boolean;
    readonly workerHeld: boolean;
    // The window the accepted announcement came from, when it carried a port (the guest checked in) or was the view's,
    // else null: the guest frame the frame's load must hold (S46). Opaque here, compared by identity only; released with
    // the build.
    readonly announcer: unknown;
}

declare const generationBrand: unique symbol;

/**
 * Counts environments. Minted only by INITIAL_LIFECYCLE and by a teardown (tornDown), and compared only with another
 * generation: the host's other counters (its probes' pings, its view writes) type-check as numbers, never as this.
 */
export type Generation = number & { readonly [generationBrand]: true };

/** What every state holds, whatever it is. */
export interface LcCommon {
    // Whether start() bound the element's app (I1): set by the `start` input, never cleared. The one record of it: the
    // element's `started` reads it, and start() checks it in the step that binds (host.ts, _bind).
    readonly started: boolean;
    // Counts environments: every teardown increments it (host.ts, `_generation`). The only clock the reducer compares.
    readonly gen: Generation;
    // The 'terminated' reasons being dispatched, innermost last (host.ts, `_terminationDispatched`, saved and restored
    // around each dispatch: the same stack, kept as one value and the call stack).
    readonly dispatching: readonly string[];
    // The 'terminated' being dispatched when the last build started, or null (R2:L-4). Kept across teardowns: only the
    // next build replaces it.
    readonly within: string | null;
}

// A build's 'terminated' waiting for its task (R1:R3-2), with the generation it belongs to. host.ts holds a
// token object instead; the two are the same rule, since every teardown both clears the token and increments the
// generation, and nothing else replaces the token.
export interface PendingTermination {
    readonly reason: string;
    readonly gen: Generation;
}

/**
 * The lifecycle's state, by `state`: a build stands (`build`) exactly while it is `loading` or `ready` (a refused build
 * is `terminated` at once); a build's 'terminated' waits for its task only in `terminated`.
 */
export type LcState =
    | (LcCommon & { readonly state: 'idle'; readonly build: null; readonly pending: null })
    | (LcCommon & { readonly state: 'loading' | 'ready'; readonly build: BuildProgress; readonly pending: null })
    | (LcCommon & { readonly state: 'terminated'; readonly build: null; readonly pending: PendingTermination | null });

/** A state in which a build stands. */
export type StandingState = Extract<LcState, { readonly state: 'loading' | 'ready' }>;

const standing = (state: LcState): state is StandingState => state.state === 'loading' || state.state === 'ready';

export const INITIAL_LIFECYCLE: LcState = Object.freeze({
    started: false,
    state: 'idle',
    gen: 0 as Generation,
    pending: null,
    dispatching: Object.freeze([]) as readonly string[],
    within: null,
    build: null,
});

// ---- the declaration: the reducer's inputs and effects, as values --------------------------------------------------

declare const fieldType: unique symbol;

/** A field of an input or an effect: the name of its type, for the docs, and the type itself, for the compiler. */
export interface Field<T> {
    readonly type: string;
    readonly optional: boolean;
    readonly [fieldType]?: T;
}

const field = <T>(type: string): Field<T> => ({ type, optional: false });
const optional = <T>(type: string): Field<T> & { readonly optional: true } => ({ type, optional: true });

type Fields = Readonly<Record<string, Field<unknown>>>;
type Simplify<T> = { [K in keyof T]: T[K] };
type FieldsOf<F extends Fields> = Simplify<
    { -readonly [K in keyof F as F[K] extends { readonly optional: true } ? never : K]: F[K] extends Field<infer T> ? T : never }
    & { -readonly [K in keyof F as F[K] extends { readonly optional: true } ? K : never]?: F[K] extends Field<infer T> ? T : never }
>;

/** The modes a build can be in. The reducer tells them apart by its build's `strict` only. */
export type LcMode = 'strict' | 'cooperative' | 'worker';

export const LC_STATES = ['idle', 'loading', 'ready', 'terminated'] as const satisfies readonly SandboxState[];
const ANY_STATE = LC_STATES;
const STANDING = ['loading', 'ready'] as const;

/**
 * An input kind: where it comes from, whether it carries the generation it was armed in (`stamped`: dropped once that
 * environment is gone, isStale), and the preconditions of one that is not stale: the states it can arrive in, and,
 * where it matters, the modes and whether the element has its app (`app`: `'none'` before start(), `'bound'` after).
 * `reduce` asserts them (`admits`); lifecycleTransitions() explores only these pairs.
 */
export interface InputKind {
    readonly from: string;
    readonly stamped: 'always' | 'optional' | 'never';
    readonly states: readonly SandboxState[];
    readonly modes?: readonly LcMode[];
    readonly app?: 'none' | 'bound';
    readonly fields: Fields;
}

/**
 * What can happen to the lifecycle. The inputs that carry `gen` come from a platform callback or a timer armed in that
 * environment, and are dropped when it is gone; the others come from the embedder's call or from the executor itself,
 * now, and carry none. A stamped input that is not stale arrives only while the environment it was armed in stands:
 * every transition but `loading` → `ready` is a teardown, which counts the generation up, and a terminated element's
 * removal or insertion, which ends no environment (S107), keeps its termination as it is. So each of them arrives only
 * on an element that has its app (`app: 'bound'`): one with no app builds nothing (design 01, the lifecycle), and no
 * input changes that; `connect`, `build` and `terminate` leave it as it is.
 */
export const LC_INPUTS = {
    // connectedCallback (host.ts, `connected`); the host does not step it when the engine refused to give a Firefox-adopted
    // element its prototype back (restorePrototype: the element stays as its `disconnect` left it, idle or terminated).
    connect: { from: 'connectedCallback', stamped: 'never', states: ANY_STATE, fields: { ctx: field<BuildContext>('BuildContext') } },
    // disconnectedCallback and adoptedCallback alike (host.ts, `disconnected`, `adopted`): the environment ends, quietly;
    // a termination stays (S107).
    disconnect: { from: 'disconnectedCallback, adoptedCallback', stamped: 'never', states: ANY_STATE, fields: {} },
    // start() stored the app it validated whole, in the one step that checks the element has none (I1): only an element
    // with no app takes it, and it builds nothing itself (start() steps `build` next).
    start: { from: 'start()', stamped: 'never', states: ANY_STATE, app: 'none', fields: {} },
    // reset(), and start() once it has bound the app.
    build: { from: 'reset(), start()', stamped: 'never', states: ANY_STATE, fields: { ctx: field<BuildContext>('BuildContext') } },
    // The build effect returned what it prepared, or threw (the reason the host gives for what it threw), for the build of
    // `gen` (LM-2: embedder code can run inside the build effect and build again, and then this build is gone). The
    // `attach` effect's own throw is a `buildFailed` of its build too. Its build is `loading` until it is attached.
    built: { from: 'the build effect', stamped: 'always', states: ['loading'], app: 'bound', fields: { prepared: field<unknown>('unknown') } },
    buildFailed: { from: 'the build or attach effect', stamped: 'always', states: ['loading'], app: 'bound', fields: { reason: field<string>('string') } },
    // The task of a build's 'terminated' (R1:R3-2), armed as the build ends.
    buildTerminationDue: { from: 'the task effect', stamped: 'always', states: ['terminated'], app: 'bound', fields: {} },
    // A termination. Without `gen`: terminate() (its reason already defaulted, R2:L-7), or a build failure
    // the executor caught. With `gen`: one the element starts (the watchdog, the view's watchdog, workerExecutionTimeout,
    // the uncaught budget, VIEW_OVERRUN, an entry failure, a host-page refusal, a second announcement, the frame-integrity
    // checks at the wrapper's load), whatever decides it (the host decides, for instance, which VIEW_OVERRUN ends the
    // sandbox); with `notices`, the lines dispatched before it, one by one. In any state: a guarded effect that throws
    // after its own output terminated ends that environment again, which changes nothing.
    terminate: { from: "terminate(), the element's own terminations, the executor", stamped: 'optional', states: ANY_STATE, fields: { reason: field<string>('string'), notices: optional<readonly Notice[]>('readonly Notice[]') } },
    // The check of the served file answered, for the build of `gen` (design 03, "The check of the file"): `finding`, the
    // reason it found, ends the build; null (the library's file, or no answer it could read) lets it go on. One per
    // build that waits for it (`checksFile`), only while that build is loading and nothing of it is framed yet.
    fileChecked: { from: 'the check of the served file', stamped: 'always', states: ['loading'], app: 'bound', modes: ['strict'], fields: { finding: field<string | null>('string | null') } },
    // The load deadline (BR:CB3): LOAD_TIMEOUT_MS of loading.
    loadDeadline: { from: 'the load deadline', stamped: 'always', states: STANDING, app: 'bound', fields: {} },
    // The wrapper's load, in the microtask the host's load handler queues (R4:L-1): `gen` as the load event found it;
    // `stillOurs` whether, in the microtask, the frame is still the element's and both are connected; `guest` the guest
    // frame's window, or null (R2:L-6, S46): compared with the build's `announcer` by identity.
    frameLoad: { from: "the wrapper's load event", stamped: 'always', states: STANDING, app: 'bound', fields: { stillOurs: field<boolean>('boolean'), guest: field<unknown>('window | null') } },
    // The view's announcement (design 03, "Who receives the first port"): heard by the host page's listener only from the
    // window that is the first frame of the element's frame (`source`), in sealed and strict mode, before any port, and
    // read there against the element's registries (startup-verdicts.ts): `finding`, the reason its version or a verdict of
    // its start-up gates gives, ends the build with no port; null lets the view get its ports in answer (`sendInitView`),
    // once per build.
    viewAnnounced: { from: "the host page's message listener", stamped: 'always', states: STANDING, app: 'bound', modes: ['strict'], fields: { source: field<unknown>('window'), finding: field<string | null>('string | null') } },
    // The guest frame's announcement (BR:CB1). `valid`: trusted, and exactly one port or worker mode's refusal; `refusal`:
    // the reason worker mode's frame gave for a worker that could not start (R2:C-5), else null; `source`:
    // the window it came from (the guest frame's: the host's listener hears no other). A strict build listens for none.
    announced: { from: "the host page's message listener", stamped: 'always', states: STANDING, app: 'bound', modes: ['cooperative', 'worker'], fields: { valid: field<boolean>('boolean'), refusal: field<string | null>('string | null'), port: field<unknown>('unknown'), source: field<unknown>('window') } },
    // The strict view's check-in on its port (R1:R3-1), with what the host checks then.
    // `wrapperStyleRefused`: the view found that the policies it inherits refuse the wrapper's style (in-sandbox-view.ts,
    // wrapperStyleInForce), which is what keeps a strict view 150 px high in its frame.
    viewReady: { from: "the view port's VIEW_READY", stamped: 'always', states: STANDING, app: 'bound', modes: ['strict'], fields: { height: field<unknown>('unknown'), stillStyleRefused: field<boolean>('boolean'), wrapperStyleRefused: field<boolean>('boolean') } },
    // The verdicts of the worker's start-up gates (design 03, "The start-up order", step 4), which the view hands on from
    // the worker's first message, on the view port after its check-in: `finding`, the reason of the first gate that did
    // not hold (startup-verdicts.ts), ends the build before anything that waited for `ready` is sent; null lets it be
    // `ready` once the view has checked in.
    workerVerdicts: { from: "the view port's WORKER_VERDICTS", stamped: 'always', states: STANDING, app: 'bound', modes: ['strict'], fields: { finding: field<string | null>('string | null') } },
    // Around each 'terminated' dispatch (the executor's; R4:L-3: every one, so the no-repeat rule holds for all).
    dispatchStarted: { from: 'the executor', stamped: 'never', states: ANY_STATE, fields: { reason: field<string>('string') } },
    dispatchEnded: { from: 'the executor', stamped: 'never', states: ANY_STATE, fields: {} },
} as const satisfies Record<string, InputKind>;

export type LcInputKind = keyof typeof LC_INPUTS;

type StampOf<S> = S extends 'always' ? { gen: Generation } : S extends 'optional' ? { gen?: Generation } : unknown;
type InputOf<K extends LcInputKind> = Simplify<{ t: K } & FieldsOf<(typeof LC_INPUTS)[K]['fields']> & StampOf<(typeof LC_INPUTS)[K]['stamped']>>;

/** An input of the reducer, derived from LC_INPUTS. */
export type LcInput = { [K in LcInputKind]: InputOf<K> }[LcInputKind];

/** An effect kind: one thing to the element's resources, or one dispatch; `variants` where one kind has several shapes. */
export interface EffectKind {
    readonly summary: string;
    readonly fields?: Fields;
    readonly variants?: readonly Fields[];
}

// The calls are marked pure: the element reads none of this at run time, and a bundle leaves it out.
export const LC_EFFECTS = {
    teardown: { summary: "host.ts, `_teardown` without its generation and pending-termination lines, which are the reducer's" },
    discardWrites: { summary: "the guest writes' overlay is dropped" },
    // host.ts, `_prepareBuild`: everything of the build that can run embedder code (the HTML sinks a host page's Trusted
    // Types default policy runs at, the warnings), into values the element does not hold yet
    build: { summary: 'prepares the build; then `built`, or `buildFailed` if it threw' },
    // host.ts, `_attachBuild`: the prepared build becomes the element's (its frame, its announcement listener, its bridge
    // and overlay); no embedder code runs there, so no other build can come in between (LM-2)
    attach: { summary: "the prepared build becomes the element's", fields: { prepared: /* @__PURE__ */ field<unknown>('unknown') } },
    // host.ts, `_checkFile`: the registration's request for documentUrl (document-check.ts), whose answer is `fileChecked`
    checkFile: { summary: 'sealed mode: the check of the served file; then `fileChecked`' },
    startLoadDeadline: { summary: 'arms the load deadline (LOAD_TIMEOUT_MS)' },
    stopLoadDeadline: { summary: 'stops the load deadline' },
    sendInitView: { summary: "strict and sealed mode, at the view's announcement: the view (`target`, the window that announced itself) gets its ports (`_setupStrictChannels`)", fields: { target: /* @__PURE__ */ field<unknown>('window') } },
    openChannel: { summary: 'cooperative and worker mode: the announced port, or none (`_setupChannel`)', fields: { port: /* @__PURE__ */ field<unknown>('unknown') } },
    closePort: { summary: 'an announced port no build takes', fields: { port: /* @__PURE__ */ field<unknown>('unknown') } },
    checkView: { summary: "the view's size and still-style warnings (R3-1)", fields: { height: /* @__PURE__ */ field<unknown>('unknown'), stillStyleRefused: /* @__PURE__ */ field<boolean>('boolean'), wrapperStyleRefused: /* @__PURE__ */ field<boolean>('boolean') } },
    flush: { summary: 'what waited for `ready` goes to the port (`_flushQueues`)' },
    startWatchdogs: { summary: "the guest's and, in strict mode, the view's" },
    startAutoResize: { summary: 'the resizer, made by the attach, writes from now on: the newest report the build sent, then each later one' },
    warn: { summary: 'a console warning', fields: { text: /* @__PURE__ */ field<string>('string') } },
    warnForeignDocument: { summary: 'once per element (CB7)' },
    dispatch: { summary: "one of the lifecycle's two events", variants: [{ event: /* @__PURE__ */ field<'ready'>("'ready'") }, { event: /* @__PURE__ */ field<'terminated'>("'terminated'"), reason: /* @__PURE__ */ field<string>('string') }] },
    notice: { summary: "a line, as 'sandbox-log'", fields: { notice: /* @__PURE__ */ field<Notice>('Notice') } },
    step: { summary: 'a nested step, synchronously', fields: { input: /* @__PURE__ */ field<LcInput>('LcInput') } },
    task: { summary: 'a step in a task of its own', fields: { input: /* @__PURE__ */ field<LcInput>('LcInput') } },
} as const satisfies Record<string, EffectKind>;

export type EffectKindName = keyof typeof LC_EFFECTS;

type EffectOf<K extends EffectKindName, D = (typeof LC_EFFECTS)[K]> =
    D extends { readonly variants: readonly (infer V extends Fields)[] } ? (V extends Fields ? Simplify<{ k: K } & FieldsOf<V>> : never)
    : D extends { readonly fields: infer F extends Fields } ? Simplify<{ k: K } & FieldsOf<F>>
    : { k: K };

/** An effect of the reducer, derived from LC_EFFECTS. */
export type Effect = { [K in EffectKindName]: EffectOf<K> }[EffectKindName];

/** Whether the declaration admits `input` in `state` (a stale one is not asked: `reduce` drops it first). */
export function admits(state: LcState, input: LcInput): boolean {
    const kind: InputKind = LC_INPUTS[input.t];
    if (!kind.states.includes(state.state)) return false;
    if (kind.app !== undefined && (kind.app === 'bound') !== state.started) return false;
    if (kind.modes === undefined || state.build === null) return true;
    const strict = state.build.strict;
    return kind.modes.some(mode => (mode === 'strict') === strict);
}

/** The exhaustiveness check of a switch over a declared union: a kind added and not handled fails to compile there. */
export function assertNever(value: never): never {
    throw mintUncodedError(Error, `[Sandbox] lifecycle: unhandled ${JSON.stringify(value)}`);
}

export interface LcOutput {
    state: LcState;
    effects: readonly Effect[];
    // Whether an effect that throws ends the sandbox (the reason `buildFailed`, reasons.ts): the completion of a build, on
    // all three of its paths, the wrapper's load, the guest's check-in and the view's. A throw there would otherwise leave
    // the build `loading`, its load deadline already stopped. These effects do not throw in practice (they are backstops);
    // one that does leaves nothing half-done behind.
    guarded?: boolean;
}

// ---- the reducer -------------------------------------------------------------------------------------------------

const NOTHING: readonly Effect[] = Object.freeze([]);

const unchanged = (state: LcState): LcOutput => ({ state, effects: NOTHING });

const top = (stack: readonly string[]): string | null => (stack.length > 0 ? stack[stack.length - 1]! : null);

// The generation-and-pending half of host.ts's `_teardown`: a new environment count, and a build's 'terminated' still
// to come is dropped with the environment (R1:R3-2). The resource half is the `teardown` effect.
function tornDown(state: LcCommon): LcCommon {
    return { started: state.started, gen: (state.gen + 1) as Generation, dispatching: state.dispatching, within: state.within };
}

// Every termination that is not a build's. Already terminated means nothing to do, which is what
// makes 'terminated' fire once per termination. Warned first, then torn down, then dispatched synchronously: terminate()
// keeps its documented synchronous event (docs/API.md, Lifecycle), and a listener reads `state` 'terminated'.
function terminateNow(state: LcState, reason: string): LcOutput {
    if (state.state === 'terminated') return unchanged(state);
    return {
        state: { ...tornDown(state), state: 'terminated', build: null, pending: null },
        effects: [{ k: 'warn', text: `[Sandbox] terminated: ${reason}` }, { k: 'teardown' }, { k: 'dispatch', event: 'terminated', reason }],
    };
}

// The termination of the build being made. The state is 'terminated' at once; the event comes in a task of its own, like
// 'ready' (R1:R3-2), so a listener added right after start() or reset() hears it; and not at all if the
// environment changed meanwhile (`buildTerminationDue` is dropped as stale).
// The one "no repeat" rule (BR:CB5; R2:L-4; R3:L-1; R4:L-3): a build started while a 'terminated' is dispatched, refused
// or failed with that very reason, ends 'terminated' and dispatches nothing, and says nothing either (the answer being
// dispatched was warned already). Without it a 'terminated' listener that built again from the same inputs recurses
// until the stack runs out (BR:CB5); with it every such build ends at once, so no listener can loop. The rule is on the
// answer, never a build skipped (R3:L-1: a skipped build would leave the element connected and 'idle').
// A refused build counts the generation up twice (`initialize` tears down, then here); the reference model counts once,
// and the oracle compares only whether it changed.
function terminateBuild(state: LcState, reason: string): LcOutput {
    if (state.state === 'terminated') return unchanged(state);
    return endBuild(state, reason);
}

// The termination of a build that is not terminated: one that stands, or the one `initialize` is making (torn down,
// and refused before it is `loading`).
function endBuild(state: LcCommon, reason: string): LcOutput {
    const repeated = state.within === reason;
    const next = { ...tornDown(state), state: 'terminated' as const, build: null, pending: null };
    const effects: Effect[] = [];
    if (!repeated) effects.push({ k: 'warn', text: `[Sandbox] terminated: ${reason}` });
    effects.push({ k: 'teardown' });
    if (repeated) return { state: next, effects };
    effects.push({ k: 'task', input: { t: 'buildTerminationDue', gen: next.gen } });
    return { state: { ...next, pending: { reason, gen: next.gen } }, effects };
}

// The element left (or never reached) a document it can build in. No event. Its environment ends, and it is `idle`;
// a terminated element has none, and stays `terminated`, with the event of its termination still to come if it is
// (S107, BD10:EMBEDDER-4: a termination holds until a build, reset(), and a move is no build): only its pending writes
// go, as for any removal.
function stop(state: LcState): LcOutput {
    if (state.state === 'terminated') return { state, effects: [{ k: 'discardWrites' }] };
    return { state: { ...tornDown(state), state: 'idle', build: null, pending: null }, effects: [{ k: 'teardown' }, { k: 'discardWrites' }] };
}

// Insertion builds the element's app from `idle` only: the state of an element with its app that is outside the document
// (`stop` leaves it there, and a build outside it, `initialize`), and of one with no app, which builds nothing. A
// terminated element is `terminated` wherever it is, since `stop` keeps it so, and insertion builds nothing there: only
// `build` (reset()) leaves `terminated` (S107; test/unit/lifecycle-transitions.test.ts enumerates the transitions out of
// it). A standing build is connected already (connectedCallback runs for an element that is not), and stays.
function connect(state: LcState, ctx: BuildContext): LcOutput {
    if (!ctx.buildsHere) {
        const stopped = stop(state);
        return { state: stopped.state, effects: [...stopped.effects, { k: 'warnForeignDocument' }] };
    }
    if (state.state !== 'idle' || !state.started) return unchanged(state);
    return initialize(state, ctx);
}

// The one place a build starts (connection, start(), reset()), then the build effect, whose answer is
// `built` or `buildFailed` (LM-2: see there). Every build runs, from a 'terminated' listener too (R3:L-1); the no-repeat
// rule is on its answer (terminateBuild). Where the element may not build (R2:L-1: one predicate, asked by every
// build), it stops instead and stays idle. Otherwise 'loading'
// first: every attempt that fails is one termination with its own reason, also from 'terminated' (reset() of a refused
// build says again why it cannot start).
function initialize(state: LcCommon, ctx: BuildContext): LcOutput {
    const within = top(state.dispatching);
    const torn: LcCommon = { ...tornDown(state), within };
    const effects: Effect[] = [{ k: 'teardown' }, { k: 'discardWrites' }];
    if (!ctx.buildsHere) return { state: { ...torn, state: 'idle', build: null, pending: null }, effects };
    const refusal = ctx.blocked;
    if (refusal !== null) {
        const refused = endBuild(torn, refusal);
        return { state: refused.state, effects: [...effects, ...refused.effects] };
    }
    const checking = ctx.served && ctx.checksFile === true;
    const build: BuildProgress = { strict: ctx.strict, served: ctx.served, announces: ctx.announces, fileCheck: checking ? 'pending' : 'none', frameLoaded: false, accepted: false, checkedIn: false, workerHeld: false, announcer: null };
    // A build that checks the file first (design 03, the start-up order, step 1): its deadline bounds the wait as well,
    // armed once, here; the build effect runs when the check lets it (`fileChecked`).
    effects.push(...(checking ? [{ k: 'startLoadDeadline' } as const, { k: 'checkFile' } as const] : [{ k: 'build' } as const]));
    return { state: { ...torn, state: 'loading', build, pending: null }, effects };
}

// The check of the served file answered (design 03): a finding ends the build with its reason, before anything was
// prepared or framed; no finding lets the build be prepared and framed now. It arrives only for the build that waits for
// it (stamped, and one per `checkFile`), so the state is that build's, `loading` and `pending`.
function fileChecked(state: LcState, input: Extract<LcInput, { t: 'fileChecked' }>): LcOutput {
    if (state.state !== 'loading' || state.build.fileCheck !== 'pending') return unchanged(state);
    if (input.finding !== null) return terminateNow(state, input.finding);
    return { state: { ...state, build: { ...state.build, fileCheck: 'answered' } }, effects: [{ k: 'build' }] };
}

// The transition to `ready`, in every mode, and the one place what waited for it is released (R5:L-1). The load
// deadline stops; the queue goes to the port in the order it was issued; the watchdogs
// are armed before 'ready' is dispatched (a 'ready' listener that resets or terminates stops them with the rest, instead
// of leaving one running for a port that is gone); the resizer is in place for the reports buffered before the port.
// The state is 'ready' before the first effect, as every state is stored before its effects run. Nothing the flush or the
// watchdogs run reads it (the host's own code, no embedder code), so that is not observable there;
// test/unit/lifecycle-reducer.test.ts pins the order.
function enterReady(state: StandingState, before: readonly Effect[] = NOTHING): LcOutput {
    return {
        state: { ...state, state: 'ready' },
        effects: [...before, { k: 'stopLoadDeadline' }, { k: 'flush' }, { k: 'startWatchdogs' }, { k: 'startAutoResize' }, { k: 'dispatch', event: 'ready' }],
        guarded: true,
    };
}

// Cooperative and worker mode complete at the guest's check-in, with its port, or, where the guest runs no bootstrap, at
// the wrapper's load, with none. Past `loading`: the port is closed, nothing else.
function finishBuild(state: StandingState, port: unknown): LcOutput {
    if (state.state !== 'loading') return { state, effects: port === null ? NOTHING : [{ k: 'closePort', port }] };
    return enterReady(state, [{ k: 'openChannel', port }]);
}

// The frame's load: the wrapper's, which is written once and has no script, or the served file's (design 03, "One
// load"), so it loads exactly once: a second load means something navigated or reloaded it. A guest or a view that
// announced itself already must be the one the load holds (S46). Then: a bootstrap's check-in completes the build, after
// this load; strict and sealed mode's view gets its ports at its own announcement, which may come before this load or
// after it, and the build completes at VIEW_READY, never on this load alone (R1:R3-1: it also fires for a view whose
// bootstrap never ran); a guest with no bootstrap completes now. A served file that loaded a document with no frame
// (another page at documentUrl, or a file whose guard stopped it) holds no view that could ever announce itself.
function frameLoad(state: LcState, input: Extract<LcInput, { t: 'frameLoad' }>): LcOutput {
    if (!input.stillOurs || !standing(state)) return unchanged(state);
    const build = state.build;
    const guarded = (output: LcOutput): LcOutput => ({ ...output, guarded: true });
    if (build.frameLoaded) return guarded(terminateNow(state, reasonText('secondLoad')));
    const loaded: StandingState = { ...state, build: { ...build, frameLoaded: true } };
    if (build.announcer !== null) return guarded(input.guest === build.announcer ? unchanged(loaded) : terminateNow(loaded, reasonText('secondLoad')));
    if (input.guest === null) return guarded(terminateNow(loaded, reasonText(build.served ? 'documentSilent' : 'frameMissing')));
    if (build.announces || build.strict) return guarded(unchanged(loaded));
    return finishBuild(loaded, null);
}

// The view's announcement, from the first frame of the element's frame (the host's listener hears no other window): the
// view gets its ports, posted to the window that spoke (design 03, "Who receives the first port"), unless its version
// or one of its gates' verdicts gave a finding: then the build ends with it, and nothing is posted to any window. One
// per build, and only while it is loading: a view that announces itself again (or once its build is ready, which only a
// view that announced itself reaches) reloaded or rewrote its document, and ends the build, as a guest frame's second
// announcement does.
function viewAnnounced(state: LcState, input: Extract<LcInput, { t: 'viewAnnounced' }>): LcOutput {
    if (state.state !== 'loading' || state.build.accepted) return terminateNow(state, reasonText('secondAnnouncement'));
    if (input.finding !== null) return terminateNow(state, input.finding);
    const announced: StandingState = { ...state, build: { ...state.build, accepted: true, announcer: input.source } };
    return { state: announced, effects: [{ k: 'sendInitView', target: input.source }], guarded: true };
}

// The guest frame's announcement: exactly one per environment, from a build that expects one. Any other (a second one,
// one strict mode's frame never sends, an untrusted or malformed one) ends the environment: a guest that reloads or
// rewrites itself announces again, and a forgery can only end its own environment (BR:PD8). Worker mode's refusal is the
// frame's one announcement: one host line, then the termination with its reason (R2:C-5).
function announced(state: LcState, input: Extract<LcInput, { t: 'announced' }>): LcOutput {
    if (!standing(state) || state.build.accepted || !state.build.announces || !input.valid) return terminateNow(state, reasonText('secondAnnouncement'));
    const build = state.build;
    if (input.refusal !== null) {
        const accepted: StandingState = { ...state, build: { ...build, accepted: true } };
        return refusedByHostPage(accepted, input.refusal);
    }
    const checkedIn: StandingState = { ...state, build: { ...build, accepted: true, announcer: input.source } };
    return { ...finishBuild(checkedIn, input.port), guarded: true };
}

// The view's check-in (R1:R3-1) and its worker's verdicts (design 03, "The start-up order", steps 4 and 5): the build is
// `ready`, and what waited for it is sent, only once both have come, in whichever order; a failed gate of the worker's
// ends the build first. One of each per build: a repeat changes nothing. Guarded, like the two other completions (see
// LcOutput.guarded).
function viewReady(state: LcState, input: Extract<LcInput, { t: 'viewReady' }>): LcOutput {
    if (state.state !== 'loading' || state.build.checkedIn) return unchanged(state);
    const checkedIn: StandingState = { ...state, build: { ...state.build, checkedIn: true } };
    const check: Effect = { k: 'checkView', height: input.height, stillStyleRefused: input.stillStyleRefused, wrapperStyleRefused: input.wrapperStyleRefused };
    if (checkedIn.build.workerHeld) return enterReady(checkedIn, [check]);
    return { state: checkedIn, effects: [check], guarded: true };
}

function workerVerdicts(state: LcState, input: Extract<LcInput, { t: 'workerVerdicts' }>): LcOutput {
    if (state.state !== 'loading' || state.build.workerHeld) return unchanged(state);
    if (input.finding !== null) return terminateNow(state, input.finding);
    const held: StandingState = { ...state, build: { ...state.build, workerHeld: true } };
    return held.build.checkedIn ? enterReady(held) : unchanged(held);
}

// A frame of ours the host page's policy refused (host.ts, `_refusedByHostPage`, for the view's refusals): one host line,
// then the termination, unless a listener of that line acted first.
function refusedByHostPage(state: LcState, reason: string): LcOutput {
    return terminate(state, { t: 'terminate', reason, gen: state.gen, notices: [{ level: 'error', text: hostLine('refusedByHostPage', reason), source: 'host' }] });
}

// A termination. With notices, the lines come first, one event each, and the termination is a nested step after them:
// the executor stops before the next notice, and before the step, once a listener tore the environment down (AR:B5;
// R4:L-2: a second line of one callback must not reach the next environment's listeners).
function terminate(state: LcState, input: Extract<LcInput, { t: 'terminate' }>): LcOutput {
    const notices = input.notices ?? [];
    if (notices.length === 0) return terminateNow(state, input.reason);
    const effects: Effect[] = [];
    for (const notice of notices) effects.push({ k: 'notice', notice });
    effects.push({ k: 'step', input: { t: 'terminate', reason: input.reason, gen: state.gen } });
    return { state, effects };
}

// Why a build is still `loading` at its deadline. A served view that never announced itself is "the document did not
// answer" (design 03, "The start-up order", step 6), and so is a check of the file that did not answer within the
// deadline (nothing was framed then): from outside the frame a missing file, another page at documentUrl,
// a header that refuses the framing or the view's script and a host page's frame-src that refuses the file look alike.
// Otherwise: once the wrapper has loaded, the frame that runs the library's startup script (the strict view, or the
// guest's bootstrap) has loaded too, and that script runs first: had it run, it would have checked in. So the host
// page's policy stopped it (R1:R3-1). Before the wrapper's load, the frame did not finish loading. A deadline bounds
// `loading` only, of the build it was started for (LM-2): the input carries that build's generation, and it acts only
// while that build is `loading`; `enterReady` stops it as well, but the bound does not rest on a timer stopped.
function loadDeadline(state: LcState): LcOutput {
    if (state.state !== 'loading') return unchanged(state);
    const build = state.build;
    if (build.served) return terminateNow(state, reasonText(build.accepted ? 'loadTimeout' : 'documentSilent'));
    // a view that checked in ran its script: what did not come is its worker's verdicts
    if (build.checkedIn) return terminateNow(state, reasonText('loadTimeout'));
    const scripted = build.strict || build.announces;
    return terminateNow(state, build.frameLoaded && scripted ? reasonText('startupBlocked') : reasonText('loadTimeout'));
}

// A build's deferred 'terminated': dispatched only if nothing tore the environment down since it was armed.
function buildTerminationDue(state: LcState): LcOutput {
    if (state.state !== 'terminated') return unchanged(state);
    const pending = state.pending;
    if (pending === null || pending.gen !== state.gen) return unchanged(state);
    return { state: { ...state, pending: null }, effects: [{ k: 'dispatch', event: 'terminated', reason: pending.reason }] };
}

/**
 * Whether `input` belongs to an environment that is gone: then `reduce` gives no effects and leaves the state as it is.
 * The inputs that carry the generation they were armed in are the kinds LC_INPUTS stamps, and the type derived from it
 * gives exactly those a `gen` (required where `stamped` is 'always'): a kind newly stamped is checked here with no list
 * to extend.
 */
export function isStale(state: LcState, input: LcInput): boolean {
    return 'gen' in input && input.gen !== undefined && input.gen !== state.gen;
}

/**
 * The lifecycle's one transition function: pure, total over the declared pairs, and the only place a next state is
 * computed. An input that is not stale and that the declaration does not admit in this state (LC_INPUTS: its states
 * and modes) throws, before anything is stored or run: the declaration is what the docs' state diagram is drawn from
 * (lifecycleTransitions), so an input it does not foresee is a bug of the declaration or of the host, never a no-op.
 * Asserted always, not only in tests: one lookup per input, a few inputs a build, and the package has no development
 * build to put it in.
 */
export function reduce(state: LcState, input: LcInput): LcOutput {
    if (isStale(state, input)) return unchanged(state);
    if (!admits(state, input)) throw mintUncodedError(Error, `[Sandbox] lifecycle: ${input.t} cannot arrive in ${state.state}${state.build === null ? '' : state.build.strict ? ' (strict)' : ' (not strict)'}`);
    switch (input.t) {
        case 'connect':
            return connect(state, input.ctx);
        case 'disconnect':
            return stop(state);
        case 'start':
            return { state: { ...state, started: true }, effects: NOTHING };
        case 'build':
            // reset() of an element with no app does nothing: there is nothing to build
            return state.started ? initialize(state, input.ctx) : unchanged(state);
        case 'built':
            // LM-2 (class L; S65). Embedder code runs inside the build effect: a host page's Trusted Types default
            // policy at each HTML sink it writes (the wrapper's srcdoc, the inert parse of the markup), a patched
            // console.warn at each warning. One that calls reset() there builds again, from inside the build, and the
            // outer build must not go on over the nested one with the element's fields: a second load deadline would
            // overwrite the first, which would never be stopped and would end the sandbox LOAD_TIMEOUT_MS later, `ready`
            // as it was; its announcement listener would go on the nested frame and overwrite the nested one's stop, so
            // one listener would outlive its environment; it would append the nested frame a second time; and its
            // failure, had it thrown, would end the nested build. So, by construction, in three parts:
            // - the build effect prepares and attaches nothing (host.ts, `_prepareBuild`), and this input carries the
            //   generation of its build: a build that a nested one replaced is stale here, and what it prepared is
            //   dropped, never the element's;
            // - the build becomes the element's in `attach`, which runs no embedder code, and every per-build resource is
            //   made there or later and released by the `teardown` effect: one frame, one listener, one deadline per build;
            // - the deadline starts here, once per build (one `built` per build effect), and acts only for its generation
            //   and only while that build is `loading` (`loadDeadline`).
            // A build that waited for the check of its file armed its deadline at its start (`initialize`): one per build.
            if (state.state !== 'loading') return unchanged(state);
            if (state.build.fileCheck === 'answered') return { state, effects: [{ k: 'attach', prepared: input.prepared }] };
            return { state, effects: [{ k: 'attach', prepared: input.prepared }, { k: 'startLoadDeadline' }] };
        case 'buildFailed':
            // A build's failure carries the generation of its build, because it is that build's answer: a refusal known
            // before building is decided inside `initialize` and needs no input, so this input comes only from the build
            // effect (or `attach`), and the only way its build can be gone by then is embedder code inside the build that
            // built again (LM-2). That nested build then stands, complete, and the outer build's failure is not the
            // sandbox's state, exactly as a build's deferred 'terminated' is not once another build started
            // (`buildTerminationDue`, R1:R3-2). Without the generation, the outer build's throw would end a build that
            // had nothing wrong with it.
            return terminateBuild(state, input.reason);
        case 'buildTerminationDue':
            return buildTerminationDue(state);
        case 'terminate':
            // an element with no app has no environment to end, and is never `terminated`
            return state.started ? terminate(state, input) : unchanged(state);
        case 'fileChecked':
            return fileChecked(state, input);
        case 'loadDeadline':
            return loadDeadline(state);
        case 'frameLoad':
            return frameLoad(state, input);
        case 'announced':
            return announced(state, input);
        case 'viewAnnounced':
            return viewAnnounced(state, input);
        case 'viewReady':
            // host.ts, `_onViewMessage` VIEW_READY: the view's check-in, the first frame on the port only its bootstrap
            // holds (R1:R3-1)
            return viewReady(state, input);
        case 'workerVerdicts':
            // host.ts, `_onViewMessage` WORKER_VERDICTS
            return workerVerdicts(state, input);
        case 'dispatchStarted':
            return { state: { ...state, dispatching: [...state.dispatching, input.reason] }, effects: NOTHING };
        case 'dispatchEnded':
            return { state: { ...state, dispatching: state.dispatching.slice(0, -1) }, effects: NOTHING };
        default:
            return assertNever(input);
    }
}

// ---- the executor ------------------------------------------------------------------------------------------------

/**
 * What the executor needs of the element. Every method does one thing to the element's resources, or dispatches one
 * event; none decides anything about the lifecycle. `step` is the executor's own entry (below, as a rule), for nested
 * steps; `task` runs one in a task of its own (setTimeout 0).
 */
export interface LifecycleHost {
    lc: LcState;
    step(input: LcInput): void;
    task(input: LcInput): void;
    teardown(): void;
    discardWrites(): void;
    // The build effect: prepares the build, and returns what it prepared, which `attach` makes the element's (LM-2).
    build(): unknown;
    attach(prepared: unknown): void;
    // The check of the served file: its answer comes back as `fileChecked`, stamped with this generation.
    checkFile(): void;
    failureReason(error: unknown, phase: 'build' | 'complete'): string;
    startLoadDeadline(): void;
    stopLoadDeadline(): void;
    sendInitView(target: unknown): void;
    openChannel(port: unknown): void;
    closePort(port: unknown): void;
    checkView(height: unknown, stillStyleRefused: boolean, wrapperStyleRefused: boolean): void;
    flush(): void;
    startWatchdogs(): void;
    startAutoResize(): void;
    warn(text: string): void;
    warnForeignDocument(): void;
    dispatchReady(): void;
    dispatchTerminated(reason: string): void;
    notice(notice: Notice): void;
}

/**
 * One step: reduce, store the state, then run its effects. The state is stored before the first effect runs, so it has
 * settled before any embedder code does (a listener reads the `state` its event announces). Steps nest synchronously,
 * with no queue and no lock: terminate() from a listener, or from a getter among a call's arguments, dispatches its
 * 'terminated' synchronously inside that listener, as docs/API.md says and the model checks. (Research 18's design runs
 * the effects of a public method at the end of its outermost call; today's code, and the S65 plan, nest them.)
 */
export function step(host: LifecycleHost, input: LcInput): void {
    const output = reduce(host.lc, input);
    host.lc = output.state;
    runEffects(host, output.effects, output.state.gen, output.guarded === true);
}

const isEmbedderFacing = (effect: Effect) => effect.k === 'dispatch' || effect.k === 'notice' || effect.k === 'step';

// The executor's one comparison of generations (AR:B5; R4:L-2; LM-2): whether the environment an output, or a
// host path's announcement, was made for was torn down since, by embedder code that ran in between (a listener of what
// was just dispatched, a Trusted Types default policy inside the build, a patched console.warn). `reduce` drops a stale
// input (isStale); this stops what is left of a run once its environment is gone. host.ts compares generations
// nowhere else, apart from a call's own environment (`_issue`, `_postRpc`; R3:L-2), and
// test/unit/lifecycle-reducer.test.ts scans for it.
const tornDownSince = (host: { readonly lc: LcState }, stampGen: Generation): boolean => host.lc.gen !== stampGen;

/**
 * Applies one output's effects in order. `stampGen` is the generation the output was computed at: before each effect the
 * executor compares it with the state's, and stops once embedder code tore the environment down in between, so nothing
 * of the output acts on the environment that replaced it (AR:B5, R4:L-2: a listener's reset or terminate is never
 * undone, here at one site). The comparison is made before every effect, not only a dispatch, a notice or a nested step,
 * because a resource effect can run embedder code too (a warning, through a patched console.warn): a `teardown` after a
 * warning whose hook built again would tear down that new build, leaving it `loading` with no frame. So no effect of a
 * gone environment runs. With `guarded`, an effect other than a dispatch that throws ends the sandbox: the completion of a
 * build (see LcOutput.guarded).
 *
 * That termination carries the output's generation. The decision: the throw is a
 * failure of the completion of this environment, so it may end this environment only. A guarded effect can run embedder
 * code (`checkView` warns, through a console.warn the page may have patched), and code that built again from there and
 * then threw would otherwise have its new build ended by the old one's failure: the same rule as a build's own failure
 * (`buildFailed{gen}`, LM-2). In every other case the generation is the current one.
 */
export function runEffects(host: LifecycleHost, effects: readonly Effect[], stampGen: Generation, guarded = false): void {
    for (const effect of effects) {
        if (tornDownSince(host, stampGen)) return;
        if (!guarded || isEmbedderFacing(effect)) {
            runEffect(host, effect, stampGen);
            continue;
        }
        try {
            runEffect(host, effect, stampGen);
        } catch (error) {
            host.step({ t: 'terminate', reason: host.failureReason(error, 'complete'), gen: stampGen });
            return;
        }
    }
}

/**
 * The same rule for a host path that is not a transition of the lifecycle (host.ts, `_handleGuestWrite`: 'fileswritten',
 * then the guest's acknowledgement): each notice dispatches one event, the next one runs only if no listener tore the
 * environment down meanwhile, and `act` runs only then too (AR:B5: an action after a listener's reset() or terminate()
 * would undo it). The terminations that carry notices are `terminate{gen, notices}`. True if `act` ran.
 */
export function runNotices(host: { readonly lc: LcState }, notices: readonly (() => void)[], act: () => void): boolean {
    const stampGen = host.lc.gen;
    for (const notice of notices) {
        notice();
        if (tornDownSince(host, stampGen)) return false;
    }
    act();
    return true;
}

function runEffect(host: LifecycleHost, effect: Effect, stampGen: Generation): void {
    switch (effect.k) {
        case 'teardown': host.teardown(); return;
        case 'discardWrites': host.discardWrites(); return;
        case 'build':
            runBuild(host, stampGen);
            return;
        case 'attach':
            // a throw while attaching is a failure of this build, like one while preparing it (`runBuild`)
            try {
                host.attach(effect.prepared);
            } catch (error) {
                host.step({ t: 'buildFailed', gen: stampGen, reason: host.failureReason(error, 'build') });
            }
            return;
        case 'checkFile': host.checkFile(); return;
        case 'startLoadDeadline': host.startLoadDeadline(); return;
        case 'stopLoadDeadline': host.stopLoadDeadline(); return;
        case 'sendInitView': host.sendInitView(effect.target); return;
        case 'openChannel': host.openChannel(effect.port); return;
        case 'closePort': host.closePort(effect.port); return;
        case 'checkView': host.checkView(effect.height, effect.stillStyleRefused, effect.wrapperStyleRefused); return;
        case 'flush': host.flush(); return;
        case 'startWatchdogs': host.startWatchdogs(); return;
        case 'startAutoResize': host.startAutoResize(); return;
        case 'warn': host.warn(effect.text); return;
        case 'warnForeignDocument': host.warnForeignDocument(); return;
        case 'dispatch':
            if (effect.event === 'ready') host.dispatchReady();
            else dispatchTerminated(host, effect.reason);
            return;
        case 'notice': host.notice(effect.notice); return;
        case 'step': host.step(effect.input); return;
        case 'task': host.task(effect.input); return;
        default: assertNever(effect);
    }
}

// The build effect: anything the build throws ends it with a reason, and a build that
// returned is attached and starts its deadline. Both answers carry the generation of the build (`stampGen`, the one its
// output was computed at), and `reduce` drops them once embedder code inside the build built again (LM-2: see `built`
// and `buildFailed` in reduce).
function runBuild(host: LifecycleHost, stampGen: Generation): void {
    let prepared: unknown;
    try {
        prepared = host.build();
    } catch (error) {
        host.step({ t: 'buildFailed', gen: stampGen, reason: host.failureReason(error, 'build') });
        return;
    }
    host.step({ t: 'built', gen: stampGen, prepared });
}

// The one place 'terminated' is dispatched (R4:L-3), with its reason on the
// dispatching stack while its listeners run, so the no-repeat rule holds for every termination, not only a build's.
// The two steps around it carry no generation and are never skipped: the stack is restored however the listeners end.
function dispatchTerminated(host: LifecycleHost, reason: string): void {
    host.step({ t: 'dispatchStarted', reason });
    try {
        host.dispatchTerminated(reason);
    } finally {
        host.step({ t: 'dispatchEnded' });
    }
}
