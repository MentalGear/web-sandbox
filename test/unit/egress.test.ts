import '@src/network'; // the network build: this file tests modes and options the default build does not have (ADR-009)
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootstrapListeners, EGRESS, UNCAUGHT_CHARACTERS_PER_SECOND, UNCAUGHT_PER_SECOND, type EgressMode } from '@src/lib/egress';
import { inSandboxScript } from '@src/lib/in-sandbox-script';
import { workerBootstrap } from '@src/lib/worker-bootstrap';
import { createBroker } from '@src/lib/rpc';
import { createSizeOf } from '@src/lib/structured-size';
import { defineWebSandbox } from '@src/host';
import { SyntaxKind, tokenize } from '../../scripts/js-tokens';
import { startWith } from './start-app';

/**
 * The egress table (class E-cpu, R5:N-1): every row has its bound and its test, and the bootstrap installs
 * exactly the listeners of its rows, doing what each row says. The per-engine enumeration of the surfaces themselves is
 * test/e2e/egress.spec.ts.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

defineWebSandbox({ documentUrl: '/sealed-document.html' });

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete (globalThis as any).bridge;
    delete (globalThis as any).sandboxFetch;
    document.body.replaceChildren();
});

// Event classes as the platform makes them: the fields on the prototype, as getters, and isTrusted an own property.
class TrustedEvent {
    readonly isTrusted = true;
    defaultPrevented = false;
    preventDefault() { this.defaultPrevented = true; }
    stopImmediatePropagation() {}
}
class ErrorEventLike extends TrustedEvent {
    constructor(private readonly init: { message?: string; error?: unknown }) { super(); }
    get message() { return this.init.message ?? ''; }
    get error() { return this.init.error; }
}
class RejectionEventLike extends TrustedEvent {
    constructor(private readonly init: { reason?: unknown; promise?: unknown }) { super(); }
    get reason() { return this.init.reason; }
    get promise() { return this.init.promise; }
}

// The bootstrap of `mode`, as the host builds it (its listeners from the table), on a stand-in global: what it registers
// on it, and what it posts on its port.
function bootstrap(mode: EgressMode, characters = UNCAUGHT_CHARACTERS_PER_SECOND) {
    const registered: { type: string; listener: (event: unknown) => void; capture: unknown }[] = [];
    vi.stubGlobal('addEventListener', (type: string, listener: (event: unknown) => void, capture: unknown) => { registered.push({ type, listener, capture }); });
    vi.stubGlobal('Event', TrustedEvent);
    vi.stubGlobal('ErrorEvent', ErrorEventLike);
    vi.stubGlobal('PromiseRejectionEvent', RejectionEventLike);
    const closed: number[] = [];
    vi.stubGlobal('close', () => closed.push(sent.length)); // the worker's own close(): how many frames had left by then
    // A port whose postMessage keeps what it is given (the bootstrap posts through MessagePort.prototype's, captured).
    class KeptPort {
        frames: any[] = [];
        postMessage(frame: unknown) { (this.frames ??= []).push(structuredClone(frame)); }
        set onmessage(_handler: unknown) {}
    }
    vi.stubGlobal('MessagePort', KeptPort);
    const port = new KeptPort();
    const sent = port.frames;
    const viewMode = mode === 'strict' || mode === 'sealed'; // sealed mode's worker runs strict mode's bootstrap, with its own rows
    const features = { externalPort: viewMode, callBudget: { calls: 1000, bytes: 67108864 }, listeners: bootstrapListeners(mode), uncaught: { count: UNCAUGHT_PER_SECOND, characters } };
    const comms = inSandboxScript(false, viewMode ? 'strict' : mode, new Proxy({}, { get: () => () => {} }) as Console, createBroker, features as any, createSizeOf);
    if (mode !== 'cooperative') comms.attach(port as unknown as MessagePort);
    const on = (type: string) => registered.filter(entry => entry.type === type).map(entry => entry.listener);
    return { registered, sent, on, closed };
}

describe('the table', () => {
    it('every row has a bound and a test, and its handling says what is done', () => {
        for (const row of EGRESS) {
            const where = `${row.realm} ${row.surface} (${row.owner})`;
            expect(row.bound.trim().length, where).toBeGreaterThan(10);
            expect(row.test.trim().length, where).toBeGreaterThan(5);
            expect(row.handling.length, where).toBeGreaterThan(0);
            expect(row.modes.length, where).toBeGreaterThan(0);
        }
    });

    it('a surface of a realm and mode is decided once per owner: no two rows of one owner say different things about it', () => {
        const seen = new Map<string, string>();
        for (const row of EGRESS) {
            for (const mode of row.modes) {
                const key = `${row.realm}|${row.surface}|${mode}|${row.owner}`;
                expect(seen.has(key), key).toBe(false);
                seen.set(key, row.handling.join(','));
            }
        }
    });

    it('rejections are cancelled after relaying, and counted, in worker and strict mode; errors in worker mode; rejectionhandled counted', () => {
        expect(bootstrapListeners('worker')).toEqual(expect.arrayContaining([
            { type: 'error', target: 'global', relay: true, cancel: true, budget: true, stop: false },
            { type: 'unhandledrejection', target: 'global', relay: true, cancel: true, budget: true, stop: false },
            { type: 'rejectionhandled', target: 'global', relay: false, cancel: false, budget: true, stop: false },
        ]));
        expect(bootstrapListeners('strict')).toEqual(expect.arrayContaining([
            { type: 'error', target: 'global', relay: false, cancel: false, budget: true, stop: false },
            { type: 'unhandledrejection', target: 'global', relay: true, cancel: true, budget: true, stop: false },
            { type: 'rejectionhandled', target: 'global', relay: false, cancel: false, budget: true, stop: false },
        ]));
        expect(bootstrapListeners('cooperative')).toEqual(expect.arrayContaining([
            { type: 'error', target: 'global', relay: true, cancel: false, budget: false, stop: false },
            { type: 'unhandledrejection', target: 'global', relay: true, cancel: false, budget: false, stop: false },
        ]));
    });

    // BD6:ISO-1 (class A: INHERITED_CONTEXT.cspPolicyText): the guest's worker inherits the host page's policy list, so a
    // violation there carries the page's policy text; the bootstrap relays it and stops it, in every mode with a worker.
    it("violations are relayed and stopped in the guest's worker (strict, sealed, worker mode); relayed in cooperative mode", () => {
        for (const mode of ['strict', 'sealed', 'worker'] as const) {
            expect(bootstrapListeners(mode).filter(row => row.type === 'securitypolicyviolation'), mode).toEqual([{ type: 'securitypolicyviolation', target: 'global', relay: true, cancel: false, budget: false, stop: true }]);
        }
        expect(bootstrapListeners('cooperative').filter(row => row.type === 'securitypolicyviolation')).toEqual([{ type: 'securitypolicyviolation', target: 'global', relay: true, cancel: false, budget: false, stop: false }]);
    });
});

describe('the bootstrap installs the listeners of its rows, and no other', () => {
    for (const mode of ['worker', 'strict', 'sealed', 'cooperative'] as const) {
        it(`${mode} mode: one capture listener per row, plus its own channel (worker mode's INIT_PORT)`, () => {
            if (mode === 'cooperative') vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
            const { registered } = bootstrap(mode);
            const expected = bootstrapListeners(mode).map(listener => listener.type);
            if (mode === 'worker') expected.push('message');
            expect(registered.map(entry => entry.type).sort()).toEqual(expected.sort());
            for (const entry of registered) expect(entry.capture, entry.type).toBe(true);
        });
    }

    it('the source: the bootstrap adds a listener to the global only from the table, and to anything else only its own channel and gate', () => {
        const tokens = tokenize(inSandboxScript.toString());
        const calls: string[] = [];
        for (let i = 0; i + 4 < tokens.length; i++) {
            if (tokens[i]!.kind !== SyntaxKind.Identifier || tokens[i]!.text !== 'apply' || tokens[i + 1]!.kind !== SyntaxKind.OpenParenToken) continue;
            const callee = tokens[i + 2]!.text;
            if (callee !== 'addGlobalListener' && callee !== 'listen') continue;
            // the event type: the first element of the argument list after the target
            const type = tokens.slice(i + 3, i + 12).map(token => token.text).join(' ');
            calls.push(`${callee} ${type}`);
        }
        // the table's loop (a listener's type is the row's), worker mode's INIT_PORT (the worker's message row), and
        // cooperative mode's DOMContentLoaded row: the startup gate (registered again by each frame it holds) and
        // auto-sizing's look at the body
        expect(calls.sort()).toEqual([
            'addGlobalListener , g , [ "message" , onInit , true',
            'addGlobalListener , g , [ listener . type , handler',
            'listen , doc , [ "DOMContentLoaded" , ( ) =>',
            'listen , doc , [ "DOMContentLoaded" , onParsed , true',
            'listen , doc , [ "DOMContentLoaded" , onParsed , true',
        ].sort());
        const rows = EGRESS.filter(row => row.owner === 'guest-script');
        expect(rows.some(row => row.realm === 'worker' && row.surface === 'message')).toBe(true);
        expect(rows.some(row => row.realm === 'cooperative' && row.surface === 'DOMContentLoaded')).toBe(true);
    });

    it("worker mode's frame listens to its Worker object only as its rows say: one WORKER_STARTED, then errors before the start", () => {
        const source = workerBootstrap.toString();
        const handlers = [...source.matchAll(/worker\.(on\w+) =/g)].map(match => match[1]!);
        expect([...new Set(handlers)].sort()).toEqual(['onerror', 'onmessage']);
        const rows = EGRESS.filter(row => row.owner === 'worker-bootstrap' && row.realm === 'worker-object').map(row => row.surface);
        for (const handler of handlers) expect(rows).toContain(handler.slice(2));
    });
});

describe('what each listener does (5:N-1)', () => {
    for (const mode of ['worker', 'strict'] as const) {
        it(`${mode} mode: an unhandled rejection is relayed, then cancelled, so the browser does not report it as well`, () => {
            const { on, sent } = bootstrap(mode);
            const event = new RejectionEventLike({ reason: new RangeError('no') });
            for (const listener of on('unhandledrejection')) listener(event);
            expect(sent.filter(frame => frame.type === 'LOG').map(frame => frame.args[0])).toContain('Uncaught (in promise) RangeError: no');
            expect(event.defaultPrevented).toBe(true);
        });

        it(`${mode} mode: past ${UNCAUGHT_PER_SECOND} uncaught errors and rejections in one second, one frame tells the element, once, and then the worker stops itself`, async () => {
            const { on, sent, closed } = bootstrap(mode);
            for (let i = 0; i <= UNCAUGHT_PER_SECOND + 10; i++) {
                const type = i % 3 === 0 ? 'error' : i % 3 === 1 ? 'unhandledrejection' : 'rejectionhandled';
                const event = type === 'error' ? new ErrorEventLike({ message: 'Uncaught Error: e', error: new Error('e') }) : new RejectionEventLike({ reason: new Error('r') });
                for (const listener of on(type)) listener(event);
            }
            await new Promise(resolve => setTimeout(resolve, 5)); // the frame leaves in a task of its own
            expect(sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET')).toEqual([{ type: 'UNCAUGHT_PAST_BUDGET' }]);
            // close() came once, after the frame had left
            expect(closed).toEqual([sent.findIndex(frame => frame.type === 'UNCAUGHT_PAST_BUDGET') + 1]);
        });

        it(`${mode} mode: past ${UNCAUGHT_CHARACTERS_PER_SECOND} characters of them, as the browser reads them (name and message, data properties; a string), at once`, async () => {
            const { on, sent } = bootstrap(mode);
            const big = new Error('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND));
            for (const listener of on('unhandledrejection')) listener(new RejectionEventLike({ reason: big }));
            await new Promise(resolve => setTimeout(resolve, 5));
            expect(sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET')).toHaveLength(1);
        });

        // S78: what the browser makes a costly report of is its own class of the object, never what the object says of itself
        const identities: [string, () => unknown][] = [
            ['an Error with its own Symbol.toStringTag', () => Object.defineProperty(new Error('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1)), Symbol.toStringTag, { value: 'X' })],
            ['an Error whose DOMException-like tag is a getter that throws', () => Object.defineProperty(new Error('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1)), Symbol.toStringTag, { get() { throw new Error('no'); } })],
            ['a plain object with a name and a message', () => ({ name: 'N', message: 'x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1) })],
            ['an object tagged as an Error that is not one', () => ({ [Symbol.toStringTag]: 'Error', message: 'x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1) })],
            ['a function with a long name', () => Object.defineProperty(() => 1, 'name', { value: 'n'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1) })],
            ['an Error whose message is a String object', () => Object.defineProperty(new Error('s'), 'message', { value: new String('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1)) })],
            ['a DOMException', () => new DOMException('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1), 'AbortError')],
            ['a DOMException tagged by defineProperty', () => Object.defineProperty(new DOMException('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1), 'AbortError'), Symbol.toStringTag, { value: 'X' })],
            ['a subclass of Error', () => new (class Failure extends Error {})('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1))],
            ['a Proxy of an Error', () => new Proxy(new Error('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1)), {})],
            ['an array that carries a message', () => Object.assign([1], { message: 'x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1) })],
            ['an Error whose name and message share the characters', () => Object.assign(new Error('m'), { name: 'n'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND / 2), message: 'm'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND / 2 + 1) })],
        ];
        for (const [label, make] of identities) {
            it(`${mode} mode: ${label} is counted by its name and message, and ends the sandbox past the characters budget`, async () => {
                const { on, sent } = bootstrap(mode);
                for (const listener of on('unhandledrejection')) listener(new RejectionEventLike({ reason: make() }));
                await new Promise(resolve => setTimeout(resolve, 5));
                expect(sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET')).toHaveLength(1);
            });
        }

        it(`${mode} mode: Error.prototype tagged by the guest changes nothing: every error is still counted by its characters`, async () => {
            const tag = Object.getOwnPropertyDescriptor(Error.prototype, Symbol.toStringTag);
            Object.defineProperty(Error.prototype, Symbol.toStringTag, { configurable: true, value: 'X' });
            try {
                const { on, sent } = bootstrap(mode);
                for (const listener of on('unhandledrejection')) listener(new RejectionEventLike({ reason: new Error('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1)) }));
                await new Promise(resolve => setTimeout(resolve, 5));
                expect(sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET')).toHaveLength(1);
            } finally {
                if (tag) Object.defineProperty(Error.prototype, Symbol.toStringTag, tag);
                else delete (Error.prototype as any)[Symbol.toStringTag];
            }
        });

        it(`${mode} mode: the characters of a report are decided before, and apart from, how the object identifies itself`, () => {
            const source = read('src/lib/in-sandbox-script.ts');
            const characters = source.slice(source.indexOf('const charactersOf = '), source.indexOf('const reportText = '));
            expect(characters).toContain('lengthOf(name) + lengthOf(message)');
            expect(characters).not.toMatch(/isErrorLike|tagOf|describe/);
        });

        it(`${mode} mode: a rejection with neither name nor message, a number or null costs nothing, and its line is as before`, async () => {
            const { on, sent } = bootstrap(mode);
            for (const reason of [{}, 42, null, undefined, Symbol('s'), [1, 2], new Map()]) {
                for (const listener of on('unhandledrejection')) listener(new RejectionEventLike({ reason }));
            }
            await new Promise(resolve => setTimeout(resolve, 5));
            expect(sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET')).toEqual([]);
            expect(sent.filter(frame => frame.type === 'LOG').map(frame => frame.args[0]).filter(line => line.startsWith('Uncaught'))).toEqual([
                'Uncaught (in promise) [object Object]', 'Uncaught (in promise) 42', 'Uncaught (in promise) null', 'Uncaught (in promise) undefined',
                'Uncaught (in promise) Symbol(s)', 'Uncaught (in promise) [object Array]', 'Uncaught (in promise) [object Map]',
            ]);
        });

        it(`${mode} mode: within the budget, nothing is said, and a getter's answer is what is counted (the browser does not call it: counted all the same, the safe side)`, async () => {
            const { on, sent } = bootstrap(mode);
            let reads = 0;
            const sneaky = new Error('small');
            Object.defineProperty(sneaky, 'message', { get() { reads++; return 'small'; } });
            for (let i = 0; i < 100; i++) for (const listener of on('unhandledrejection')) listener(new RejectionEventLike({ reason: sneaky }));
            await new Promise(resolve => setTimeout(resolve, 5));
            expect(sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET')).toEqual([]);
            expect(reads).toBe(100); // once per rejection
        });
    }

    it('cooperative mode: relayed, not cancelled (the guest document\'s console is its own), and not counted', () => {
        vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
        const { on } = bootstrap('cooperative');
        const event = new RejectionEventLike({ reason: new Error('r') });
        for (const listener of on('unhandledrejection')) listener(event);
        expect(event.defaultPrevented).toBe(false);
        expect(on('rejectionhandled')).toEqual([]);
    });

    it('the element ends the sandbox on the frame, with the documented reason', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const el = document.createElement('web-sandbox') as any;
        document.body.appendChild(el);
        startWith(el, { mode: 'worker' });
        const { port1 } = new MessageChannel();
        el._port = port1;
        const reasons: string[] = [];
        el.addEventListener('terminated', (e: CustomEvent) => reasons.push(e.detail.reason));
        el._onGuestMessage(port1, () => {}, { type: 'UNCAUGHT_PAST_BUDGET' }, null);
        expect(reasons).toEqual(['the guest raised more uncaught errors or unhandled rejections in one second than their budget allows']);
        expect(read('docs/API.md')).toContain('the guest raised more uncaught errors or unhandled rejections in one second than their budget allows');
        port1.close();
    });
});

// BD1:TST-1 (class G): the fields of an event the platform hands a listener are accessors of a prototype the guest can
// replace, so a listener reads them through the getters captured before guest code runs (readEvent), and a replaced
// accessor changes nothing it counts or relays. The same listeners run in every mode below (sealed mode's worker runs
// strict mode's bootstrap with its own rows); test/unit/event-reads.test.ts scans that none reads an event's member.
describe('a guest that replaces the accessors of the events the listeners read changes nothing they count or relay (BD1:TST-1)', () => {
    const spoofed = (prototype: object, fields: Record<string, unknown>) => {
        const saved = Object.fromEntries(Object.keys(fields).map(name => [name, Object.getOwnPropertyDescriptor(prototype, name)!]));
        for (const [name, value] of Object.entries(fields)) Object.defineProperty(prototype, name, { configurable: true, get: () => value });
        return () => { for (const [name, descriptor] of Object.entries(saved)) Object.defineProperty(prototype, name, descriptor); };
    };
    const big = () => new Error('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND));
    const lines = (sent: any[]) => sent.filter(frame => frame.type === 'LOG').map(frame => String(frame.args[0]));

    for (const mode of ['worker', 'strict', 'sealed'] as const) {
        it(`${mode} mode: three rejections of more than the characters budget, with PromiseRejectionEvent.prototype.reason replaced to answer 'x', end the sandbox, and are relayed as they are`, async () => {
            const { on, sent } = bootstrap(mode);
            const restore = spoofed(RejectionEventLike.prototype, { reason: 'x' });
            try {
                for (let i = 0; i < 3; i++) for (const listener of on('unhandledrejection')) listener(new RejectionEventLike({ reason: big() }));
            } finally {
                restore();
            }
            await new Promise(resolve => setTimeout(resolve, 5));
            expect(sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET')).toEqual([{ type: 'UNCAUGHT_PAST_BUDGET' }]);
            expect(lines(sent).filter(line => line.startsWith('Uncaught (in promise) Error: xxx'))).toHaveLength(3);
            expect(lines(sent)).not.toContain('Uncaught (in promise) x');
        });

        it(`${mode} mode: three uncaught errors of more than the characters budget, with ErrorEvent.prototype's message and error replaced, end the sandbox`, async () => {
            const { on, sent } = bootstrap(mode);
            const restore = spoofed(ErrorEventLike.prototype, { message: 'x', error: undefined });
            try {
                for (let i = 0; i < 3; i++) for (const listener of on('error')) listener(new ErrorEventLike({ message: 'Uncaught Error: ' + 'x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND), error: big() }));
            } finally {
                restore();
            }
            await new Promise(resolve => setTimeout(resolve, 5));
            expect(sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET')).toEqual([{ type: 'UNCAUGHT_PAST_BUDGET' }]);
            if (mode !== 'worker') return; // strict and sealed mode relay an error from the prelude, which has its own test (strict-view-budget.test.ts)
            expect(lines(sent).filter(line => line.startsWith('Uncaught Error: xxx'))).toHaveLength(3);
            expect(lines(sent)).not.toContain('Uncaught x');
        });
    }

    it('cooperative mode: the relayed line of a rejection and of an error is the real one, not what the replaced accessors answer', () => {
        vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
        // the bootstrap's own end of the channel it announces: its postMessage (the captured one, KeptPort's) keeps frames on it
        const ends: { frames: unknown[] }[] = [];
        vi.stubGlobal('MessageChannel', class { port1 = { frames: [] as unknown[] }; port2 = {}; constructor() { ends.push(this.port1); } });
        const { on } = bootstrap('cooperative');
        const restoreReason = spoofed(RejectionEventLike.prototype, { reason: 'x' });
        const restoreError = spoofed(ErrorEventLike.prototype, { message: 'x', error: undefined });
        try {
            for (const listener of on('unhandledrejection')) listener(new RejectionEventLike({ reason: new Error('the real reason') }));
            for (const listener of on('error')) listener(new ErrorEventLike({ message: 'Uncaught Error: the real error', error: new Error('the real error') }));
        } finally {
            restoreReason();
            restoreError();
        }
        expect(lines(ends[0]!.frames).filter(line => line.startsWith('Uncaught'))).toEqual(['Uncaught (in promise) Error: the real reason', 'Uncaught Error: the real error']);
    });
});

// S83: the budget of uncaught errors counts a rejected reason by an upper bound of the text the browser reads or makes of
// it, whatever its `typeof`: an object's or a function's name and message, a primitive's own text (a symbol's
// description, a bigint's digits). The reasons below are a closed list with an entry for every `typeof` (a Record over
// the union: a new one fails to compile until it is listed). Each one alone is past a budget one character shorter than
// its text, so it is counted at least as that text; and fits a budget a quarter longer plus 8, so an ordinary reason is
// not counted far past its text and a healthy guest ends no sooner.
describe('a rejected reason of every `typeof` is counted at least as the text the browser reports of it (S83)', () => {
    const typeOf = (value: unknown) => typeof value;
    type TypeofResult = ReturnType<typeof typeOf>;
    const sixteenToThe = (k: number) => 16n ** BigInt(k);
    const bigints: bigint[] = [0n, 1n, -1n, 9n, 10n, -(10n ** 400n), 2n ** 4096n - 1n];
    for (let k = 1; k <= 64; k++) bigints.push(sixteenToThe(k) - 1n, -sixteenToThe(k)); // the most decimal digits for their hex digits
    const REASONS = {
        string: ['x', 'x'.repeat(4096)],
        number: [0, -0, 7, -1.2345678901234567e-6, -1.7976931348623157e308, 5e-324, -123456789012345680000, NaN, -Infinity],
        bigint: bigints,
        boolean: [true, false],
        symbol: [Symbol(), Symbol(''), Symbol('x'), Symbol('x'.repeat(4096)), Symbol.for('registered'), Symbol.iterator],
        undefined: [undefined],
        object: [null, new Error('m'), new TypeError('x'.repeat(4096)), { name: 'N', message: 'x'.repeat(100) }, { name: new String('wrapped name') }],
        function: [function named() {}, Object.assign(() => {}, { message: 'x'.repeat(100) })],
    } satisfies Record<TypeofResult, readonly unknown[]>;
    // What the browser reads or makes of a reason: an object's or a function's string name and message, a primitive's text.
    const textOf = (reason: unknown): string => {
        if (reason === null || (typeof reason !== 'object' && typeof reason !== 'function')) return String(reason);
        const { name, message } = reason as { name?: unknown; message?: unknown };
        const field = (value: unknown) => (typeof value === 'string' || value instanceof String ? String(value) : '');
        return field(name) + field(message);
    };
    const pastAfter = async (mode: EgressMode, characters: number, reason: unknown) => {
        const { on, sent } = bootstrap(mode, characters);
        for (const listener of on('unhandledrejection')) listener(new RejectionEventLike({ reason }));
        await new Promise(resolve => setTimeout(resolve, 5)); // the frame leaves in a task of its own
        return sent.some(frame => frame.type === 'UNCAUGHT_PAST_BUDGET');
    };

    for (const [type, reasons] of Object.entries(REASONS)) {
        it(`${type}: every reason listed is of that type, and its text is not empty`, () => {
            for (const reason of reasons) {
                expect(typeof reason).toBe(type);
                expect(textOf(reason).length).toBeGreaterThan(0);
            }
        });
        for (const mode of ['worker', 'strict', 'sealed'] as const) {
            it(`${mode} mode, ${type}: past a budget one character shorter than its text, within one a quarter longer plus 8`, async () => {
                for (const reason of reasons) {
                    const length = textOf(reason).length;
                    expect(await pastAfter(mode, length - 1, reason), `${String(reason).slice(0, 40)} past ${length - 1}`).toBe(true);
                    expect(await pastAfter(mode, Math.ceil(length * 1.25) + 8, reason), `${String(reason).slice(0, 40)} within ${Math.ceil(length * 1.25) + 8}`).toBe(false);
                }
            });
        }
    }

    it('a count that cannot be made is past the budget: a bigint whose text the captured function cannot make', async () => {
        const toString = BigInt.prototype.toString;
        BigInt.prototype.toString = () => { throw new RangeError('too long'); }; // before the bootstrap captures it
        try {
            expect(await pastAfter('sealed', UNCAUGHT_CHARACTERS_PER_SECOND, 1n)).toBe(true);
        } finally {
            BigInt.prototype.toString = toString;
        }
    });

    it('the guest replacing what the count reads after the start changes nothing: Symbol.prototype.description and BigInt.prototype.toString', async () => {
        const { on, sent } = bootstrap('sealed');
        const description = Object.getOwnPropertyDescriptor(Symbol.prototype, 'description')!;
        const toString = BigInt.prototype.toString;
        Object.defineProperty(Symbol.prototype, 'description', { get: () => '', configurable: true });
        BigInt.prototype.toString = () => '';
        try {
            for (const listener of on('unhandledrejection')) listener(new RejectionEventLike({ reason: Symbol('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND)) }));
        } finally {
            Object.defineProperty(Symbol.prototype, 'description', description);
            BigInt.prototype.toString = toString;
        }
        await new Promise(resolve => setTimeout(resolve, 5));
        expect(sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET')).toHaveLength(1);
    });
});

// BD15:REALM-2: the guest shares its realm with the bootstrap, so it can put any field a property descriptor reads on
// Object.prototype: an inherited `get` or `set` makes a descriptor literal with `value` throw, an inherited `value` or
// `writable` one with `get`, and the other two change what a literal leaves out. The listeners count an error or a
// rejection first, on a path that builds no descriptor, then cancel it, then relay it, so none of these turns the budget
// off: past the count, or past the characters, the frame that ends the sandbox leaves. test/e2e/uncaught-poisoned-fields.spec.ts
// floods the same in the browsers.
describe('an inherited descriptor field on Object.prototype does not turn off the budget of uncaught errors and rejections (BD15:REALM-2)', () => {
    const POISONS: readonly (readonly [string, unknown])[] = [['get', function () {}], ['set', function () {}], ['value', 1], ['writable', true], ['enumerable', true], ['configurable', true]];

    /** Runs each listener of `type` on each event with `field` on Object.prototype, as the guest sets it; how many threw. */
    function dispatchPoisoned(on: (type: string) => ((event: unknown) => void)[], type: string, events: readonly unknown[], field: string, value: unknown): number {
        const listeners = on(type);
        let threw = 0;
        Object.defineProperty(Object.prototype, field, { value, writable: true, enumerable: false, configurable: true });
        try {
            for (const event of events) {
                for (const listener of listeners) {
                    try {
                        listener(event);
                    } catch {
                        threw++;
                    }
                }
            }
        } finally {
            delete (Object.prototype as Record<string, unknown>)[field];
        }
        return threw;
    }
    const pastFrames = (sent: any[]) => sent.filter(frame => frame.type === 'UNCAUGHT_PAST_BUDGET');
    const settle = () => new Promise(resolve => setTimeout(resolve, 5)); // the frame leaves in a task of its own

    for (const mode of ['worker', 'strict', 'sealed'] as const) {
        for (const [field, value] of [...POISONS, ['none (control)', undefined] as const]) {
            const poison = field === 'none (control)' ? '__unpoisoned__' : field;

            it(`${mode} mode, Object.prototype.${field}: ${UNCAUGHT_PER_SECOND + 1} small rejections are past the count, each cancelled`, async () => {
                const { on, sent } = bootstrap(mode);
                const events = Array.from({ length: UNCAUGHT_PER_SECOND + 1 }, () => new RejectionEventLike({ reason: new Error('r') }));
                expect(dispatchPoisoned(on, 'unhandledrejection', events, poison, value)).toBe(0);
                await settle();
                expect(pastFrames(sent)).toEqual([{ type: 'UNCAUGHT_PAST_BUDGET' }]);
                expect(events.every(event => event.defaultPrevented)).toBe(true);
            });

            it(`${mode} mode, Object.prototype.${field}: one rejection of more than ${UNCAUGHT_CHARACTERS_PER_SECOND} characters is past the characters`, async () => {
                const { on, sent } = bootstrap(mode);
                const events = [new RejectionEventLike({ reason: new Error('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1)) })];
                expect(dispatchPoisoned(on, 'unhandledrejection', events, poison, value)).toBe(0);
                await settle();
                expect(pastFrames(sent)).toEqual([{ type: 'UNCAUGHT_PAST_BUDGET' }]);
            });

            it(`${mode} mode, Object.prototype.${field}: ${UNCAUGHT_PER_SECOND + 1} small errors are past the count, and one of more than ${UNCAUGHT_CHARACTERS_PER_SECOND} characters is past the characters`, async () => {
                const small = bootstrap(mode);
                const errors = Array.from({ length: UNCAUGHT_PER_SECOND + 1 }, () => new ErrorEventLike({ message: 'Uncaught Error: e', error: new Error('e') }));
                expect(dispatchPoisoned(small.on, 'error', errors, poison, value)).toBe(0);
                const large = bootstrap(mode);
                const big = [new ErrorEventLike({ message: 'Uncaught Error: ' + 'x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND), error: new Error('x') })];
                expect(dispatchPoisoned(large.on, 'error', big, poison, value)).toBe(0);
                await settle();
                expect(pastFrames(small.sent)).toEqual([{ type: 'UNCAUGHT_PAST_BUDGET' }]);
                expect(pastFrames(large.sent)).toEqual([{ type: 'UNCAUGHT_PAST_BUDGET' }]);
                if (mode === 'worker') expect(errors.every(event => event.defaultPrevented)).toBe(true); // worker mode's row cancels errors
            });
        }
    }

    it('before the port is attached, the frame waits without the outbox: attach() posts it after the lines that waited, then the Ready line, and the worker stops', async () => {
        const registered: { type: string; listener: (event: unknown) => void }[] = [];
        vi.stubGlobal('addEventListener', (type: string, listener: (event: unknown) => void) => { registered.push({ type, listener }); });
        vi.stubGlobal('Event', TrustedEvent);
        vi.stubGlobal('ErrorEvent', ErrorEventLike);
        vi.stubGlobal('PromiseRejectionEvent', RejectionEventLike);
        const closed: number[] = [];
        class KeptPort {
            frames: any[] = [];
            postMessage(frame: unknown) { (this.frames ??= []).push(structuredClone(frame)); }
            set onmessage(_handler: unknown) {}
        }
        vi.stubGlobal('MessagePort', KeptPort);
        const port = new KeptPort();
        vi.stubGlobal('close', () => closed.push(port.frames.length));
        const features = { externalPort: true, sealed: true, callBudget: { calls: 1000, bytes: 67108864 }, listeners: bootstrapListeners('sealed'), uncaught: { count: UNCAUGHT_PER_SECOND, characters: UNCAUGHT_CHARACTERS_PER_SECOND } };
        const comms = inSandboxScript(false, 'strict', new Proxy({}, { get: () => () => {} }) as Console, createBroker, features as any, createSizeOf);
        const on = (type: string) => registered.filter(entry => entry.type === type).map(entry => entry.listener);
        const events = [new RejectionEventLike({ reason: new Error('x'.repeat(UNCAUGHT_CHARACTERS_PER_SECOND + 1)) })];
        expect(dispatchPoisoned(on, 'unhandledrejection', events, 'get', function () {})).toBe(0);
        await settle();
        comms.attach(port as unknown as MessagePort);
        const types = port.frames.map(frame => frame.type === 'LOG' ? String(frame.args[0]) : frame.type);
        expect(types.filter(type => type === 'UNCAUGHT_PAST_BUDGET')).toHaveLength(1);
        expect(types.indexOf('UNCAUGHT_PAST_BUDGET')).toBeLessThan(types.indexOf('sealed Ready'));
        expect(closed).toEqual([port.frames.length]);
    });
});
