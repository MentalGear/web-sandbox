/**
 * What guest code may find on a worker's global object, in worker mode, in strict mode and in sealed mode: one allowlist ({@link WORKER_GLOBALS}) and the two that derive from it.
 */

/**
 * The names of the platform's request makers (the three the request gate governs, request-gate.ts, and the two helper
 * interfaces of `XMLHttpRequest`): the one list that both readers take. Strict mode's worker keeps them and gates them;
 * sealed mode's worker has no network, so it does not have them at all ({@link SEALED_WORKER_GLOBALS}).
 */
export const NETWORK_WORKER_GLOBALS = ['fetch', 'XMLHttpRequest', 'XMLHttpRequestEventTarget', 'XMLHttpRequestUpload', 'WebSocket'] as const;

/**
 * The allowlist of worker mode, from which strict mode's and sealed mode's derive (VR:V1; ADR-005 G4 amendment).
 *
 * Why an allowlist. A worker inherits its creator's policy, and connect-src is meant to govern every request it
 * makes, but an engine can miss one of its network APIs: Firefox (146) sent `new EventSource(url)` from a worker to
 * an origin connect-src blocks, and loaded `new FontFace(name, 'url(…)')` past font-src, with no violation — while
 * fetch, XMLHttpRequest, WebSocket and importScripts from the same worker were refused, and EventSource in the
 * document was refused. A denylist of such APIs would have to know every engine's gaps and every future API. So the
 * worker keeps only the globals listed here, and the prelude deletes every other name before any guest code runs.
 * A name that is not listed is gone, whatever it is; a new platform API stays out until someone lists it.
 *
 * The globals that can make a request at all are four, each measured as governed by the policy on Chromium, Firefox
 * and WebKit (test/e2e/worker-globals-and-termination.spec.ts, "V1"): fetch and XMLHttpRequest and WebSocket (connect-src),
 * which the bootstrap then replaces with the request gate's (in-sandbox-script.ts, S74), and importScripts (script-src),
 * which strict mode's worker does not have (STRICT_WORKER_GLOBALS). Everything else listed makes no request: the language's built-ins, timers, events,
 * messaging inside the worker, encoding, streams, crypto, blobs and URLs, IndexedDB (present, but `open()` is denied in
 * the opaque origin on every engine), canvas and WebGL on an
 * OffscreenCanvas (no URL), WebCodecs (bytes in, frames out), performance and scheduling. WebAssembly's streaming
 * compilation reads a Response the guest's fetch already made (and it is kept only with `scriptUnsafe`:
 * {@link workerGlobalsFor}). `Request`, `Response` and `Headers` are values, and `BroadcastChannel` reaches only the
 * guest's own opaque origin.
 *
 * Deliberately absent (they request, or exist to): EventSource, WebTransport, WebSocketStream, FontFace and `fonts`,
 * `caches`, Notification (its icon), the Service Worker and Push interfaces, nested Worker and SharedWorker (a realm
 * this prelude never reaches), the RTC interfaces, MediaSource, BackgroundFetch, Reporting. On the navigator:
 * `serviceWorker` and `connection`. Absent too, because an engine answers them from the host page's per-origin state
 * (BD5:ISO-1, BD5:ISO-2): `Permissions`, `PermissionStatus` and `StorageManager`, and the navigator's `permissions` and
 * `storage`.
 *
 * Every name listed here is classified against every row of the host page's context a sandbox document inherits
 * (SEALED_REACH, sealed-reach.ts; S74, class A): a name added to a list fails test/unit/sealed-reach.test.ts until it has
 * a surface there, which says what it is to each row.
 *
 * Absent too, the worker's own channel to its parent (R4:M-1): `postMessage`, `onmessage` and
 * `onmessageerror`. A dedicated worker's postMessage reaches the Worker object in the document that made it (worker
 * mode's hidden frame, strict mode's view), and that document runs on the host page's thread in Firefox and WebKit:
 * every message is deserialized there, outside every budget the library keeps (measured with four 8 MiB messages per
 * timer tick: Firefox's host page 77% busy, WebKit's 30–42%). The library's own MessagePort, behind the bootstrap's
 * budgets, is the only path from the worker to its parent. The bootstrap of worker mode needs the platform's postMessage
 * once, to tell its frame it runs (WORKER_STARTED): keepOnlyWorkerGlobals hands it the function it found, read before
 * anything is deleted, and nothing else in the worker can reach it. Strict mode's prelude needs none. Messages INTO the
 * worker (INIT_PORT, INIT_WORKER) still arrive: they are `message` events on the global, which the bootstraps listen to
 * with addEventListener.
 *
 * The guest's code runs in this one agent (BD12:REALM-1; ONE_AGENT_ABSENT, below): no name here starts another agent
 * or posts to the document that made the worker, and neither `crossOriginIsolated` nor `SharedArrayBuffer` is offered.
 */
export const WORKER_GLOBALS: readonly string[] = [
    // ECMAScript (no SharedArrayBuffer: ONE_AGENT_ABSENT; Atomics without shared memory reads and writes a plain typed
    // array as an index does, and its `wait` throws on one)
    'globalThis', 'Infinity', 'NaN', 'undefined', 'eval', 'isFinite', 'isNaN', 'parseFloat', 'parseInt',
    'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape',
    'Object', 'Function', 'Array', 'Number', 'Boolean', 'String', 'Symbol', 'BigInt', 'Date', 'RegExp', 'Promise',
    'Proxy', 'Reflect', 'JSON', 'Math', 'Intl', 'Atomics', 'Iterator', 'Temporal',
    'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError',
    'SuppressedError', 'InternalError',
    'ArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array',
    'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array',
    'BigUint64Array', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'DisposableStack',
    'AsyncDisposableStack', 'WebAssembly',
    // the worker's own scope: identity, timers, errors (no postMessage, onmessage or onmessageerror, and no
    // crossOriginIsolated: above, and ONE_AGENT_ABSENT)
    'self', 'location', 'navigator', 'origin', 'isSecureContext', 'name', 'close',
    'onerror', 'onrejectionhandled', 'onunhandledrejection',
    'onlanguagechange', 'onoffline', 'ononline', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
    'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'structuredClone', 'reportError', 'atob', 'btoa',
    'console', 'performance', 'crypto', 'indexedDB', 'createImageBitmap', 'scheduler',
    'DedicatedWorkerGlobalScope', 'WorkerGlobalScope', 'WorkerLocation', 'WorkerNavigator',
    // the four that request, each governed by the policy on every engine (measured): the network names
    // (NETWORK_WORKER_GLOBALS), which sealed mode's worker does not have, and importScripts
    ...NETWORK_WORKER_GLOBALS, 'importScripts',
    // values and events
    'Request', 'Response', 'Headers', 'FormData', 'AbortController', 'AbortSignal', 'Event', 'EventTarget',
    'CustomEvent', 'ErrorEvent', 'MessageEvent', 'ProgressEvent', 'PromiseRejectionEvent', 'CloseEvent',
    'SecurityPolicyViolationEvent', 'DOMException', 'QuotaExceededError', 'DOMStringList',
    'MessageChannel', 'MessagePort', 'BroadcastChannel',
    // bytes, text, streams, URLs, crypto
    'Blob', 'File', 'FileList', 'FileReader', 'FileReaderSync', 'URL', 'URLSearchParams', 'URLPattern',
    'TextDecoder', 'TextEncoder', 'TextDecoderStream', 'TextEncoderStream', 'CompressionStream', 'DecompressionStream',
    'ReadableStream', 'ReadableStreamDefaultReader', 'ReadableStreamBYOBReader', 'ReadableStreamBYOBRequest',
    'ReadableStreamDefaultController', 'ReadableByteStreamController', 'WritableStream', 'WritableStreamDefaultWriter',
    'WritableStreamDefaultController', 'TransformStream', 'TransformStreamDefaultController',
    'ByteLengthQueuingStrategy', 'CountQueuingStrategy', 'Crypto', 'CryptoKey', 'SubtleCrypto',
    // storage of the guest's own opaque origin, locks, scheduling (no permissions and no StorageManager: BD5:ISO-1, BD5:ISO-2)
    'IDBCursor', 'IDBCursorWithValue', 'IDBDatabase', 'IDBFactory', 'IDBIndex', 'IDBKeyRange', 'IDBObjectStore',
    'IDBOpenDBRequest', 'IDBRecord', 'IDBRequest', 'IDBTransaction', 'IDBVersionChangeEvent',
    'Lock', 'LockManager', 'MediaCapabilities', 'Scheduler', 'TaskController',
    'TaskSignal', 'TaskPriorityChangeEvent',
    // performance
    'Performance', 'PerformanceEntry', 'PerformanceMark', 'PerformanceMeasure', 'PerformanceObserver',
    'PerformanceObserverEntryList', 'PerformanceResourceTiming', 'PerformanceServerTiming',
    // geometry, images, canvas and WebGL on an OffscreenCanvas (no URL anywhere)
    'DOMMatrix', 'DOMMatrixReadOnly', 'DOMPoint', 'DOMPointReadOnly', 'DOMQuad', 'DOMRect', 'DOMRectReadOnly',
    'ImageData', 'ImageBitmap', 'ImageBitmapRenderingContext', 'OffscreenCanvas', 'OffscreenCanvasRenderingContext2D',
    'CanvasGradient', 'CanvasPattern', 'Path2D', 'TextMetrics',
    'WebGLRenderingContext', 'WebGL2RenderingContext', 'WebGLActiveInfo', 'WebGLBuffer', 'WebGLContextEvent',
    'WebGLFramebuffer', 'WebGLObject', 'WebGLProgram', 'WebGLQuery', 'WebGLRenderbuffer', 'WebGLSampler',
    'WebGLShader', 'WebGLShaderPrecisionFormat', 'WebGLSync', 'WebGLTexture', 'WebGLTransformFeedback',
    'WebGLUniformLocation', 'WebGLVertexArrayObject',
    // WebCodecs: bytes in, frames out
    'AudioData', 'AudioDecoder', 'AudioEncoder', 'EncodedAudioChunk', 'EncodedVideoChunk', 'VideoColorSpace',
    'VideoDecoder', 'VideoEncoder', 'VideoFrame', 'ImageDecoder', 'ImageTrack', 'ImageTrackList',
];

/**
 * The names no worker allowlist has, so that the guest's code in strict, sealed and worker mode runs in exactly one agent
 * and reads the same whatever isolation the engine gives that agent (BD12:REALM-1). Memory shared with another agent
 * (`SharedArrayBuffer`, WebAssembly's shared memory) is what cross-origin isolation unlocks: the base of a fine timer (one agent counting while another reads), and memory a
 * receiver reads while the guest changes it. On WebKit a `blob:` worker made by a document with
 * `Cross-Origin-Embedder-Policy: require-corp` reads isolated and can post shared memory, while the document and the
 * host page read not isolated (the engine ledger's `worker-coep-isolation`): the served file's header in sealed mode, the
 * host page's in strict and worker mode. With `scriptUnsafe` (which keeps `WebAssembly`, and which sealed mode refuses)
 * the guest's worker can make shared memory, and two routes lead out of its agent: the library's port, where every value
 * of the guest's is measured before it is posted and the measure refuses shared memory by its kind, whatever the
 * engine's clone does (structured-size.ts, SNAPSHOT_REFUSED_KINDS; the view's frames of strict mode's prelude carry
 * strings and numbers it checked), and the names that post or clone a value (AGENT_MESSAGING, below), none of which
 * reaches an agent that runs guest code. Each name, with why it is absent; src/lib/worker-globals.test.ts fails on a
 * list that has one.
 */
export const ONE_AGENT_ABSENT = {
    Worker: "starts a second agent that would run the guest's code",
    SharedWorker: "starts an agent shared between documents, which would run the guest's code",
    postMessage: "the worker's own channel to the document that made it, another agent (also absent for R4:M-1, above)",
    crossOriginIsolated: "reads whether the worker is isolated, which on WebKit follows the document's `Cross-Origin-Embedder-Policy` (the served file's, or the host page's): without the name every guest reads `undefined`. In sealed mode, which has no `WebAssembly` (workerGlobalsFor) and no `SharedArrayBuffer` (below), nothing else tells the two apart; with `scriptUnsafe` a guest can still learn that the header is sent on WebKit, by posting a shared memory on a channel of its own, which succeeds there alone: a fact of the deployment, not data",
    SharedArrayBuffer: "shared memory's constructor, which an engine offers only in an agent it isolates (Chromium and Firefox; WebKit's isolated worker has none): without the name no guest makes shared memory from it, and its presence tells no guest that it is isolated. Sealed mode, which has no `WebAssembly` either, has no shared memory at all, and neither has strict and worker mode without `scriptUnsafe`. With `scriptUnsafe` a shared `WebAssembly.Memory` still has a `SharedArrayBuffer` as its buffer, so there the name's absence keeps every guest's global object the same, and does not take shared memory away: the routes out of the agent refuse it (above)",
} as const satisfies Record<string, string>;

/**
 * Every name of the worker allowlists that posts a value to another agent or clones one (BD12:REALM-1), with why none
 * reaches an agent that runs guest code: with the names of ONE_AGENT_ABSENT gone, the guest has no second agent of its
 * own to hand a port or a value to. SEALED_REACH classifies them as one surface (`messaging`, sealed-reach.ts), whose
 * `coep` cells are these reasons, and test/e2e/sealed-reach.spec.ts holds, in the sealed worker of every engine, that
 * every global of it whose prototype has a `postMessage` is listed here. What else keeps a value for another agent of
 * the same origin stores nothing there: `indexedDB` is refused in the opaque origin on every engine, Web Locks are
 * secure-context only (SECURE_CONTEXT_ONLY), and strict and sealed mode mint no `blob:` URL (`URL.createObjectURL` is
 * removed).
 */
export const AGENT_MESSAGING = {
    MessageChannel: "makes two entangled ports, both the guest's: with no `Worker`, `SharedWorker` or `postMessage` (ONE_AGENT_ABSENT) it has no other agent to give one to, so a message on them stays in its agent",
    MessagePort: "posts on a port of the guest's own channel (above), or the library's, which the bootstrap keeps in a closure that no guest code reaches and posts on only what its measure admitted",
    BroadcastChannel: "posts to every channel of the same name in its origin, the guest's opaque origin, which it shares only with the library's documents and workers that made it (the view or worker mode's frame, and their probe, scan and policy-canary workers): none of them constructs or listens on one (test/unit/bootstrap-builds.test.ts), so a message reaches the guest's own channels alone",
    structuredClone: 'clones a value within its own agent, and posts it nowhere',
} as const satisfies Record<string, string>;

/**
 * What the worker has only when it is a secure context (S74, class A: INHERITED_CONTEXT.secureContext). A worker is one
 * when its owner is, and a document when its top-level page's URL is potentially trustworthy, so on Firefox and WebKit
 * the guest's `blob:` worker has these, and `isSecureContext` reads true, exactly when the host page's URL is `https:` or
 * a loopback host; Chromium counts that worker as not secure on every page. Strict and sealed mode's worker has none of
 * them on any engine, and reads `isSecureContext` as false: the globals and navigator members are off its allowlists
 * (STRICT_WORKER_GLOBALS, STRICT_WORKER_NAVIGATOR_MEMBERS), and {@link removeSecureContextOnly} deletes the members of
 * kept interfaces and pins `isSecureContext`. That is the surface Chromium's worker has on every page, so the guest's API
 * is the same whatever the host page and the engine, and nothing of the host page's URL reaches the guest through it.
 *
 * The list is what differs on Chromium, Firefox and WebKit between the sealed worker of a host page served from a URL that
 * is not potentially trustworthy and one on a loopback host, every global and every member it leads to compared
 * (test/e2e/sealed-reach.spec.ts, which fails on any name that differs). `navigator.deviceMemory` and `navigator.gpu` are
 * secure-context only too, and absent from the worker on every engine of the suite.
 */
export const SECURE_CONTEXT_ONLY = {
    globals: [
        'SubtleCrypto', 'CryptoKey', 'Lock', 'LockManager', 'AudioDecoder', 'AudioEncoder', 'VideoDecoder', 'VideoEncoder',
        'ImageDecoder', 'ImageTrack', 'ImageTrackList', 'PerformanceServerTiming',
    ],
    navigator: ['locks', 'deviceMemory', 'gpu'],
    /** [interface, member]: a member of the interface's prototype. */
    members: [['Crypto', 'subtle'], ['Crypto', 'randomUUID'], ['PerformanceResourceTiming', 'serverTiming']],
} as const satisfies { globals: readonly string[]; navigator: readonly string[]; members: readonly (readonly [string, string])[] };

const secureContextOnly = (list: readonly string[]) => (name: string) => list.includes(name);

/**
 * Strict mode's worker: {@link WORKER_GLOBALS} without `importScripts`, and without the names only a secure context has
 * ({@link SECURE_CONTEXT_ONLY}). The strict policy's script-src is the view
 * bootstrap's hash (ADR-005), so `importScripts()` can never load anything there; it is not offered at all, and with it
 * goes the one request API whose refusals an engine reported elsewhere (Firefox raises them in the view). The strict
 * worker requests only through fetch, XMLHttpRequest and WebSocket, which the request gate governs (in-sandbox-script.ts).
 */
export const STRICT_WORKER_GLOBALS: readonly string[] = WORKER_GLOBALS.filter(name => name !== 'importScripts' && !secureContextOnly(SECURE_CONTEXT_ONLY.globals)(name));

/**
 * Sealed mode's worker (ADR-008): {@link STRICT_WORKER_GLOBALS} without the request makers ({@link NETWORK_WORKER_GLOBALS}).
 * Sealed mode has no network, so its worker does not have `fetch`, `XMLHttpRequest` or `WebSocket` (nor the two
 * `XMLHttpRequest` helper interfaces) as names, and nothing in its source captures or installs them: a name that is
 * absent needs no check that refuses it. {@link keepOnlyWorkerGlobals} deletes each from the global object and from the
 * scope prototypes it lives on, as any name off the list.
 */
export const SEALED_WORKER_GLOBALS: readonly string[] = STRICT_WORKER_GLOBALS.filter(name => !(NETWORK_WORKER_GLOBALS as readonly string[]).includes(name));

/**
 * The allowlist a build passes to {@link keepOnlyWorkerGlobals}: `globals` without `WebAssembly` unless `scriptUnsafe`
 * (R1:R2-5), since WebKit compiles it under a policy without `'wasm-unsafe-eval'`. Off the list, the worker deletes it as
 * every other name, and fails closed. Sealed mode refuses `scriptUnsafe`, so its worker never has it.
 */
export const workerGlobalsFor = (globals: readonly string[], scriptUnsafe: boolean): readonly string[] =>
    scriptUnsafe ? globals : globals.filter(name => name !== 'WebAssembly');

/**
 * What guest code may find on the worker's navigator (its prototype's members): no `serviceWorker`, no `connection`, no
 * `permissions` and no `storage` (BD5:ISO-1, BD5:ISO-2: SEALED_REACH, the `permissionState` column, sealed-reach.ts).
 */
export const WORKER_NAVIGATOR_MEMBERS: readonly string[] = [
    'appCodeName', 'appName', 'appVersion', 'platform', 'product', 'userAgent', 'language', 'languages',
    'onLine', 'hardwareConcurrency', 'deviceMemory', 'globalPrivacyControl', 'locks', 'mediaCapabilities', 'gpu',
];

/** Strict mode's worker's navigator: {@link WORKER_NAVIGATOR_MEMBERS} without the ones only a secure context has. */
export const STRICT_WORKER_NAVIGATOR_MEMBERS: readonly string[] = WORKER_NAVIGATOR_MEMBERS.filter(name => !secureContextOnly(SECURE_CONTEXT_ONLY.navigator)(name));

/**
 * Deletes every global of the worker that is not in `allowed`, and every member of its navigator's prototype that is
 * not in `navigatorMembers`, before any other script of the library or the guest runs in the worker. Stringified
 * into the worker's source (host.ts); self-contained, and it reaches nothing but `g`, the object literals' own
 * Object, and the arguments. The global's names live in two places (all three engines): interfaces (and a
 * few members) are own properties of the global object, the scope's attributes and operations (`fetch`, `fonts`,
 * `caches`, `importScripts`, …) are on DedicatedWorkerGlobalScope.prototype and WorkerGlobalScope.prototype; both are
 * pruned, up to EventTarget.prototype (its methods are listeners, nothing more).
 *
 * Fails closed: a name off the list that is still there after its deletion (non-configurable), unless it is a constant
 * (a primitive value), throws, and so does a global object with no `WorkerNavigator.prototype` or whose `navigator` is
 * not of it, and the worker
 * script ends there, before the library's channel or any guest code exists: the worker never attaches its port
 * (worker mode) or its entry never starts (strict mode, "the guest entry failed to start").
 *
 * Returns the platform's postMessage of the worker, read before anything is deleted, or null: the one function of the
 * worker's own channel to its parent (above), for the bootstrap that has a use for it (worker mode's, once). A caller
 * that does not keep the value leaves nothing that holds it.
 */
export function keepOnlyWorkerGlobals(g: object, allowed: readonly string[], navigatorMembers: readonly string[]): ((message: unknown) => void) | null {
    const O = ({}).constructor as ObjectConstructor;
    const found = (g as { postMessage?: unknown }).postMessage; // read once, before the pruning below deletes it
    const postToParent = typeof found === 'function' ? found as (message: unknown) => void : null;
    // The navigator's members are pruned on its interface's prototype, `WorkerNavigator.prototype`, reached through the
    // interface, an own property of the global object (all three engines), never through `navigator`, a getter of the
    // scope's prototype that an own property of the same name hides (BD10:OPEN-1). Fails closed: the worker does not
    // start without the interface, or with a navigator of another prototype (below).
    const navigatorInterface = (g as { WorkerNavigator?: { prototype?: unknown } }).WorkerNavigator;
    const navigatorPrototype = typeof navigatorInterface === 'function' ? navigatorInterface.prototype : null;
    if (navigatorPrototype === null || typeof navigatorPrototype !== 'object') throw new Error('[Sandbox] the worker found no WorkerNavigator.prototype; it did not start');
    // A WebIDL constant (Chromium's TEMPORARY and PERSISTENT on DedicatedWorkerGlobalScope.prototype) is a
    // non-configurable data property holding a number: it cannot be deleted, and a primitive makes no request.
    const isConstant = (descriptor: PropertyDescriptor) => 'value' in descriptor && (descriptor.value === null || (typeof descriptor.value !== 'object' && typeof descriptor.value !== 'function'));
    const prune =(owner: object | null, keep: readonly string[], where: string) => {
        if (!owner) return;
        const names = O.getOwnPropertyNames(owner);
        for (let i = 0; i < names.length; i++) {
            const name = names[i]!;
            if (keep.includes(name) || (name === 'constructor' && owner !== g)) continue; // a prototype keeps its constructor
            Reflect.deleteProperty(owner, name);
            const left = O.getOwnPropertyDescriptor(owner, name);
            if (!left || isConstant(left)) continue;
            throw new Error('[Sandbox] the worker could not remove ' + where + name + '; it did not start');
        }
    };
    const eventTargetPrototype = (g as { EventTarget?: { prototype: object } }).EventTarget?.prototype ?? null;
    prune(g, allowed, '');
    for (let scope = O.getPrototypeOf(g); scope && scope !== eventTargetPrototype && scope !== O.prototype; scope = O.getPrototypeOf(scope)) {
        prune(scope, allowed, '');
    }
    prune(navigatorPrototype, navigatorMembers, 'navigator.');
    const navigator = (g as { navigator?: unknown }).navigator;
    if (navigator === null || typeof navigator !== 'object' || O.getPrototypeOf(navigator) !== navigatorPrototype) throw new Error("[Sandbox] the worker's navigator is not a WorkerNavigator; it did not start");
    return postToParent;
}

/**
 * Strict and sealed mode's worker, right after keepOnlyWorkerGlobals (which took the secure-context-only globals and
 * navigator members off: STRICT_WORKER_GLOBALS, STRICT_WORKER_NAVIGATOR_MEMBERS): deletes each member of `members`
 * (SECURE_CONTEXT_ONLY.members, [interface, member] of the interface's prototype), and puts `isSecureContext` on the
 * global object as `false`, every copy on its prototype chain removed. Stringified into the worker's source (host.ts);
 * self-contained, and it reaches nothing but `g`, the object literals' own Object and the arguments.
 *
 * Fails closed, as keepOnlyWorkerGlobals does: a member that is still there after its deletion, or an `isSecureContext`
 * that cannot be put in place, throws, and the worker script ends there, before the library's channel or any guest code
 * exists (strict mode's entry never starts).
 */
export function removeSecureContextOnly(g: object, members: readonly (readonly [string, string])[]) {
    const O = ({}).constructor as ObjectConstructor;
    const remove = (owner: object, name: string, where: string) => {
        Reflect.deleteProperty(owner, name);
        if (O.getOwnPropertyDescriptor(owner, name)) throw new Error('[Sandbox] the worker could not remove ' + where + name + '; it did not start');
    };
    for (let i = 0; i < members.length; i++) {
        const member = members[i]!;
        const found = (g as Record<string, unknown>)[member[0]];
        const prototype = typeof found === 'function' ? (found as { prototype?: unknown }).prototype : undefined;
        if (prototype !== null && typeof prototype === 'object') remove(prototype, member[1], member[0] + '.prototype.');
    }
    for (let owner: object | null = g; owner && owner !== O.prototype; owner = O.getPrototypeOf(owner)) remove(owner, 'isSecureContext', '');
    if (!Reflect.defineProperty(g, 'isSecureContext', { value: false, writable: false, enumerable: true, configurable: false })) {
        throw new Error('[Sandbox] the worker could not put isSecureContext in place; it did not start');
    }
}
