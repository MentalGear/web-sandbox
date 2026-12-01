import { describe, expect, it } from 'vitest';
import { AGENT_PATH, Divergence, ENTRY_IMPORT_REASON, ENTRY_NOT_REGISTERED_REASON, ENTRY_TEXTS, EXECUTION_TIMEOUT_REASON, LifecycleModel, type Cmd, type ConfigDesc, type Observation } from '../model/lifecycle-model';
import { generate, mulberry32, shrink } from '../model/generator';

/**
 * The lifecycle model itself (test/model/lifecycle-model.ts), on hand-written traces of the findings of R4 and R5: for each
 * finding, the trace of the element's behaviour with the defect is a divergence, and the trace of the fixed element is
 * not. Every expectation here is one the element meets.
 */

const valid = (mode: 'strict' | 'cooperative' | 'worker', extra: Partial<Extract<ConfigDesc, { kind: 'valid' }>> = {}): ConfigDesc => ({
    kind: 'valid', mode, scriptUnsafe: true, guestWrites: false, watchdog: undefined, execTimeout: undefined, html: 'agent', fetch: false, limits: 'none', variant: 0,
    ...(mode === 'strict' ? { entry: 'agent.js' as const } : {}),
    ...extra,
});

// An observed event: from a task unless `depth` says otherwise; frozen; the element's state as the model expects it.
function seen(model: LifecycleModel, type: string, detail: unknown, more: Partial<Observation> = {}): Observation {
    return { type, detail, depth: 0, inDom: false, state: type === 'ready' ? 'ready' : type === 'terminated' ? 'terminated' : model.state, frozen: true, now: 0, ...more };
}

// One operation with nothing dispatched inside it but what `inside` dispatches.
function op(model: LifecycleModel, cmd: Cmd, inside: () => void = () => {}, now = 0) {
    const frame = model.begin(cmd, now);
    inside();
    model.end(frame, { threw: frame.expectThrow, warned: frame.expectWarn ? 1 : 0, state: model.state });
    return frame;
}

function standing(mode: 'strict' | 'cooperative' | 'worker', config: ConfigDesc = valid(mode)): LifecycleModel {
    const model = new LifecycleModel(mode);
    op(model, { op: 'start', cfg: config, methods: 'echo' });
    op(model, { op: 'insert' });
    expect(model.state).toBe('loading');
    return model;
}

describe('the lifecycle model on the round reports', () => {
    describe("round 4, L-1: a frame's load completed a build inside the embedder's appendChild() or remove()", () => {
        it('before the fix: `ready` inside the DOM operation is a divergence', () => {
            const model = standing('cooperative', valid('cooperative', { noScripts: true, html: 'plain' }));
            expect(() => op(model, { op: 'insert' }, () => model.event(seen(model, 'ready', null, { depth: 1, inDom: true })))).toThrow(Divergence);
        });
        it('after it: `ready` comes from a task, after the move', () => {
            const model = standing('cooperative', valid('cooperative', { noScripts: true, html: 'plain' }));
            op(model, { op: 'insert' });
            model.event(seen(model, 'ready', null));
            expect(model.state).toBe('ready');
            expect(() => model.event(seen(model, 'ready', null))).toThrow(/already ready/);
        });
    });

    describe('round 4, L-3: the no-repeat rule holds for every `terminated`, not only a build\'s', () => {
        const reason = ENTRY_NOT_REGISTERED_REASON;
        // A ready strict app whose files lack its entry, as a commit of the guest's removal leaves them: its next
        // build is refused with that reason.
        function withoutItsEntry(): LifecycleModel {
            const model = standing('strict');
            model.event(seen(model, 'ready', null));
            delete model.files['agent.js'];
            return model;
        }
        function trace(model: LifecycleModel) {
            // terminate(reason) from ready; its listener rebuilds, and the build is refused with that very reason
            op(model, { op: 'terminate', reason }, () => {
                model.event(seen(model, 'terminated', { reason }, { depth: 1 }));
                op(model, { op: 'reset' });
                model.eventEnd('terminated');
            });
        }
        it('before the fix: a second `terminated` with the reason is a divergence', () => {
            const model = withoutItsEntry();
            trace(model);
            expect(model.pendingTermination).toBeNull();
            expect(() => model.event(seen(model, 'terminated', { reason }))).toThrow(/unexpected terminated/);
        });
        it('after it: the rebuild ends `terminated` and dispatches nothing', () => {
            const model = withoutItsEntry();
            trace(model);
            expect(model.state).toBe('terminated');
            expect(model.quiet).toBe(true);
            model.finish();
        });
        it('a refusal with another reason is dispatched, in a task', () => {
            const model = withoutItsEntry();
            op(model, { op: 'terminate', reason: 'bye' }, () => {
                model.event(seen(model, 'terminated', { reason: 'bye' }, { depth: 1 }));
                op(model, { op: 'reset' });
                model.eventEnd('terminated');
            });
            expect(model.pendingTermination).toEqual({ reason, gen: model.gen });
            model.event(seen(model, 'terminated', { reason }));
            expect(model.quiet).toBe(true);
        });
    });

    describe('round 5, L-1: a call made while loading that timed out before `ready` still ran', () => {
        function trace(model: LifecycleModel) {
            const frame = op(model, { op: 'call', method: 'act', spec: { k: 'mark' }, timeout: 20 }, () => {}, 0);
            const id = frame.callId!;
            model.settled(id, { status: 'rejected', code: 'TIMEOUT' }, 25); // still loading
            model.event(seen(model, 'ready', null, { now: 40 }));
            return id;
        }
        it('before the fix: its line after `ready` is a divergence', () => {
            const model = standing('strict');
            const id = trace(model);
            expect(() => model.event(seen(model, 'sandbox-log', { type: 'LOG', level: 'log', args: [`[env:${model.env!.id}] mark ${id}`], source: 'guest' }))).toThrow(/timed out before ready and ran anyway/);
        });
        it('after it: the call never runs, and a call after `ready` does', () => {
            const model = standing('strict');
            trace(model);
            const after = op(model, { op: 'call', method: 'act', spec: { k: 'mark' } }).callId!;
            model.event(seen(model, 'sandbox-log', { type: 'LOG', level: 'log', args: [`[env:${model.env!.id}] mark ${after}`], source: 'guest' }));
            model.settled(after, { status: 'resolved', value: after }, 60);
            model.finish();
        });
        it('a TIMEOUT before the timeout has passed is a divergence', () => {
            const model = standing('strict');
            const id = op(model, { op: 'call', method: 'act', spec: { k: 'mark' }, timeout: 20 }, () => {}, 0).callId!;
            expect(() => model.settled(id, { status: 'rejected', code: 'TIMEOUT' }, 5)).toThrow(/TIMEOUT after 5 ms/);
        });
    });

    describe('round 5, L-3: `terminated` and `fileschanged` details were not frozen', () => {
        it('before the fix: a detail that is not frozen is a divergence', () => {
            const model = standing('strict');
            expect(() => op(model, { op: 'terminate', reason: 'x' }, () => model.event(seen(model, 'terminated', { reason: 'x' }, { depth: 1, frozen: false })))).toThrow(/not frozen/);
        });
        it('after it: frozen details pass, and a terminated event is synchronous with terminate()', () => {
            const model = standing('strict');
            op(model, { op: 'terminate', reason: 'x' }, () => {
                model.event(seen(model, 'terminated', { reason: 'x' }, { depth: 1 }));
                model.eventEnd('terminated');
            });
            expect(() => op(model, { op: 'terminate', reason: 'y' })).not.toThrow(); // a no-op while terminated
            expect(() => op(model, { op: 'reset' }, () => {})).not.toThrow();
            const model2 = standing('strict');
            expect(() => op(model2, { op: 'terminate', reason: 'x' })).toThrow(/expected .*terminated.* not dispatched/);
        });
    });

    describe('round 5, L-2 and N-4/L-4: the byte budget and one diff for guest writes', () => {
        it('a guest call heavier than maxBytesPerSecond is ARGS_NOT_TRANSFERABLE, never BUSY', () => {
            const model = standing('strict', valid('strict', { limits: 'tinyBytes' }));
            model.event(seen(model, 'ready', null));
            const busy = op(model, { op: 'call', method: 'act', spec: { k: 'callHost' } }).callId!;
            expect(() => model.settled(busy, { status: 'resolved', value: 'code:BUSY' }, 1)).toThrow(/ARGS_NOT_TRANSFERABLE/);
            const fine = op(model, { op: 'call', method: 'act', spec: { k: 'callHost' } }).callId!;
            model.settled(fine, { status: 'resolved', value: 'code:ARGS_NOT_TRANSFERABLE' }, 1);
        });
        it('a withdrawn write is announced once, with nothing listed', () => {
            const model = standing('cooperative', valid('cooperative', { guestWrites: true }));
            model.event(seen(model, 'ready', null));
            const write = op(model, { op: 'call', method: 'act', spec: { k: 'write', path: 'w/a.txt', text: 'v1' } }).callId!;
            model.event(seen(model, 'fileswritten', { paths: ['w/a.txt'] }));
            model.settled(write, { status: 'resolved', value: 'ok' }, 1);
            const remove = op(model, { op: 'call', method: 'act', spec: { k: 'remove', path: 'w/a.txt' } }).callId!;
            model.event(seen(model, 'fileswritten', { paths: ['w/a.txt'] }));
            model.settled(remove, { status: 'resolved', value: 'ok' }, 2);
            const frame = model.begin({ op: 'listWrites' }, 3);
            model.end(frame, { threw: null, warned: 0, state: 'ready', listed: [] });
            // the same bytes again: not announced
            const again = op(model, { op: 'call', method: 'act', spec: { k: 'write', path: 'data.txt', text: 'v2' } }).callId!;
            model.event(seen(model, 'fileswritten', { paths: ['data.txt'] }));
            model.settled(again, { status: 'resolved', value: 'ok' }, 4);
            op(model, { op: 'call', method: 'act', spec: { k: 'write', path: 'data.txt', text: 'v2' } });
            expect(() => model.event(seen(model, 'fileswritten', { paths: ['data.txt'] }))).toThrow(/changes nothing listed/);
        });
        it('a change is applied at its announcement: a listener that terminates leaves it listed and committable', () => {
            const model = standing('cooperative', valid('cooperative', { guestWrites: true }));
            model.event(seen(model, 'ready', null));
            const write = op(model, { op: 'call', method: 'act', spec: { k: 'write', path: 'w/a.txt', text: 'v1' } }).callId!;
            model.event(seen(model, 'fileswritten', { paths: ['w/a.txt'] }));
            op(model, { op: 'terminate', reason: 'from a listener' }, () => {
                model.event(seen(model, 'terminated', { reason: 'from a listener' }, { depth: 2 }));
                model.eventEnd('terminated');
            });
            model.eventEnd('fileswritten');
            model.settled(write, { status: 'rejected', code: 'TERMINATED' }, 1);
            const list = model.begin({ op: 'listWrites' }, 2);
            model.end(list, { threw: null, warned: 0, state: 'terminated', listed: [{ path: 'w/a.txt', change: 'write', text: 'v1' }] });
            op(model, { op: 'commit', paths: ['w/a.txt', 'w/a.txt'], code: false }, () => model.event(seen(model, 'fileschanged', { paths: ['w/a.txt'] }, { depth: 1 })));
            expect(model.files['w/a.txt']).toBe('v1');
        });
    });
});

describe('design 01: an element with no app stays idle', () => {
    it('inserted, moved, reset, terminated or removed, it builds nothing and dispatches nothing; a call is refused at once', () => {
        const model = new LifecycleModel('strict');
        for (const cmd of [{ op: 'insert' }, { op: 'insert' }, { op: 'reset' }, { op: 'terminate', reason: 'bye' }, { op: 'foreign' }, { op: 'insert' }, { op: 'remove' }, { op: 'insert' }] as Cmd[]) {
            op(model, cmd);
            expect([model.state, model.env, model.pendingTermination], cmd.op).toEqual(['idle', null, null]);
        }
        const call = op(model, { op: 'call', method: 'act', spec: { k: 'mark' } }).callId!;
        expect(() => model.settled(call, { status: 'rejected', code: 'TIMEOUT' }, 1)).toThrow(/expected TERMINATED/);
    });
    it('a `terminated` or a `ready` from it is a divergence; start() then builds it', () => {
        const model = new LifecycleModel('strict');
        op(model, { op: 'insert' });
        expect(() => op(model, { op: 'terminate', reason: 'bye' }, () => model.event(seen(model, 'terminated', { reason: 'bye' }, { depth: 1 })))).toThrow(/unexpected terminated/);
        const fresh = new LifecycleModel('strict');
        op(fresh, { op: 'insert' });
        expect(() => fresh.event(seen(fresh, 'ready', null))).toThrow(/ready while the model is idle/);
        op(fresh, { op: 'start', cfg: valid('strict'), methods: 'echo' });
        expect(fresh.state).toBe('loading');
    });
});

describe('design 01, I1: one app per element', () => {
    it('a second start() throws a TypeError in every state and changes nothing; not throwing it is a divergence', () => {
        const model = standing('strict');
        expect(op(model, { op: 'start', cfg: valid('cooperative'), methods: null }).expectThrow).toBe('TypeError');
        expect(model.state).toBe('loading');
        model.event(seen(model, 'ready', null));
        const again = model.begin({ op: 'start', cfg: valid('strict'), methods: 'echo' }, 0);
        expect(() => model.end(again, { threw: null, warned: 0, state: 'ready' })).toThrow(/threw null, expected TypeError/);
    });
    it('a start() whose arguments are unusable throws and binds nothing: a later one binds', () => {
        const model = new LifecycleModel('strict');
        for (const cfg of [{ kind: 'unknownMode', mode: 'iframe' }, { kind: 'unusable', why: 'notObject' }, valid('strict', { scriptUnsafe: 'true' }), valid('strict', { watchdog: -1 }), valid('strict', { limits: 'bogus' }), valid('strict', { entry: 'missing.js' })] as ConfigDesc[]) {
            expect(op(model, { op: 'start', cfg, methods: 'echo' }).expectThrow, JSON.stringify(cfg)).toBe('TypeError');
            expect(model.started).toBe(false);
        }
        expect(op(model, { op: 'start', cfg: valid('strict', { execTimeout: 'NaN' }), methods: 'echo' }).expectThrow).toBe('TypeError');
        expect(op(model, { op: 'start', cfg: valid('cooperative', { execTimeout: 'NaN' }), methods: 'echo' }).expectThrow).toBeNull(); // cooperative mode ignores it
        expect(model.started).toBe(true);
    });
});

describe('S107 (BD10:EMBEDDER-4): a termination holds until reset()', () => {
    function terminated(mode: 'strict' | 'cooperative'): LifecycleModel {
        const model = standing(mode);
        model.event(seen(model, 'ready', null));
        op(model, { op: 'terminate', reason: 'bye' }, () => {
            model.event(seen(model, 'terminated', { reason: 'bye' }, { depth: 1 }));
            model.eventEnd('terminated');
        });
        return model;
    }
    it('before the fix: a move, a removal and insertion, or an adoption and return that build the app again are a divergence', () => {
        for (const moves of [[{ op: 'insert' }], [{ op: 'remove' }, { op: 'insert' }], [{ op: 'foreign' }, { op: 'insert' }]] as Cmd[][]) {
            const model = terminated('cooperative');
            for (const cmd of moves) op(model, cmd);
            expect([model.state, model.env], JSON.stringify(moves)).toEqual(['terminated', null]);
            expect(() => model.event(seen(model, 'ready', null)), JSON.stringify(moves)).toThrow(/ready while the model is terminated/);
        }
    });
    it('after it: the element stays terminated through every move, and reset() builds it', () => {
        const model = terminated('strict');
        for (const cmd of [{ op: 'insert' }, { op: 'remove' }, { op: 'insert' }, { op: 'foreign' }, { op: 'insert' }] as Cmd[]) {
            op(model, cmd);
            expect(model.state, cmd.op).toBe('terminated');
        }
        op(model, { op: 'reset' });
        expect(model.state).toBe('loading');
        model.event(seen(model, 'ready', null));
    });
    it("a removal keeps a build's termination still to come: its event from the task is the element's", () => {
        const model = standing('strict');
        model.event(seen(model, 'ready', null));
        delete model.files['agent.js'];
        op(model, { op: 'reset' });
        expect(model.pendingTermination?.reason).toBe(ENTRY_NOT_REGISTERED_REASON);
        op(model, { op: 'remove' });
        expect(model.state).toBe('terminated');
        model.event(seen(model, 'terminated', { reason: ENTRY_NOT_REGISTERED_REASON }));
        expect(model.quiet).toBe(true);
    });
});

describe("backlog S72: the view's first overrun is a host line the model allows in a standing strict environment", () => {
    const line = (model: LifecycleModel) => seen(model, 'sandbox-log', { type: 'LOG', level: 'warn', args: ['[Sandbox] the view spent more than 2000 ms on one operation; a second such operation within 5 minutes ends the sandbox.'], source: 'host' });
    it('strict, loading or ready: allowed', () => {
        const model = standing('strict');
        model.event(line(model));
        model.event(seen(model, 'ready', null));
        model.event(line(model));
    });
    it('another mode, or no standing environment: a divergence; and the second overrun\'s termination stays one', () => {
        const cooperative = standing('cooperative');
        expect(() => cooperative.event(line(cooperative))).toThrow(/host line not allowed here/);
        const strict = standing('strict');
        strict.event(seen(strict, 'ready', null));
        op(strict, { op: 'terminate', reason: 'bye' }, () => {
            strict.event(seen(strict, 'terminated', { reason: 'bye' }, { depth: 1 }));
            strict.eventEnd('terminated');
        });
        expect(() => strict.event(line(strict))).toThrow(/host line not allowed here/);
        const ended = standing('strict');
        ended.event(seen(ended, 'ready', null));
        expect(() => ended.event(seen(ended, 'terminated', { reason: 'the view spent more than 2000 ms on one operation twice within 5 minutes' }))).toThrow(/unexpected terminated/);
    });
});

describe('the generator', () => {
    it('mulberry32 is deterministic', () => {
        const a = mulberry32(42);
        const b = mulberry32(42);
        expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    });
    it('the same seed gives the same sequence, in its mode', () => {
        expect(generate(7)).toEqual(generate(7));
        expect(generate(3).mode).toBe('strict');
        expect(generate(4).mode).toBe('cooperative');
        expect(generate(5).mode).toBe('worker');
        expect(generate(7, 'sealed')).toEqual(generate(7, 'sealed'));
        expect(generate(3, 'sealed').mode).toBe('sealed');
    });
    it("a sealed sequence's configs are sealed mode's, and mostly ones start() takes: scriptUnsafe off, no fetch bridge", () => {
        let configs = 0;
        let usable = 0;
        for (let seed = 1; seed <= 500; seed++) {
            for (const cmd of generate(seed, 'sealed').cmds) {
                if (cmd.op !== 'start') continue;
                configs++;
                if (cmd.cfg.kind === 'valid') expect(cmd.cfg.mode).toBe('sealed');
                if (cmd.cfg.kind === 'valid' && cmd.cfg.scriptUnsafe === false && !cmd.cfg.fetch) usable++;
            }
        }
        expect(usable / configs).toBeGreaterThan(0.6);
    });
    it('shrinking keeps a failing command and drops the rest', async () => {
        const sequence = generate(11);
        const culprit = sequence.cmds[Math.floor(sequence.cmds.length / 2)]!;
        const minimal = await shrink(sequence, async (candidate) => candidate.cmds.includes(culprit), 200);
        expect(minimal.cmds).toEqual([culprit]);
    });
});

describe('the generator', () => {
    // What an entry of another text does when it runs is not the model's to predict (ENTRY_TEXTS): a write over the
    // entry with a plain text would end the next build with "the guest entry failed to start", which the model forbids.
    it('writes over the entry only one of the entry texts, in every command, argument getter and listener plan', () => {
        const texts: string[] = [];
        const collect = (cmd: Cmd | undefined) => {
            if (!cmd || cmd.op !== 'call') return;
            if (cmd.spec.k === 'write' && cmd.spec.path === AGENT_PATH) texts.push(cmd.spec.text);
            collect(cmd.getter);
        };
        for (let seed = 1; seed <= 2000; seed++) {
            for (const sequence of [generate(seed), generate(seed, 'sealed')]) {
                for (const cmd of sequence.cmds) collect(cmd);
                for (const plan of sequence.plans) collect(plan.action);
            }
        }
        expect(texts.length).toBeGreaterThan(100);
        expect([...new Set(texts)].filter(text => !ENTRY_TEXTS.includes(text))).toEqual([]);
    });
});

describe('the lifecycle model in sealed mode, on the default build', () => {
    const sealed = (extra: Partial<Extract<ConfigDesc, { kind: 'valid' }>> = {}): ConfigDesc => valid('strict', { mode: 'sealed', scriptUnsafe: false, ...extra });
    // A sealed build, the check of its file answered for the registration before it.
    function sealedStanding(config: ConfigDesc = sealed()): LifecycleModel {
        const model = new LifecycleModel('sealed');
        model.servedFile = { finding: null };
        model.fileAnswered(true);
        op(model, { op: 'start', cfg: config, methods: 'echo' });
        op(model, { op: 'insert' });
        expect(model.state).toBe('loading');
        return model;
    }
    it('start() is refused for scriptUnsafe, the fetch bridge and a network mode, and takes any workerExecutionTimeout', () => {
        for (const cfg of [sealed({ scriptUnsafe: true }), sealed({ fetch: true }), { kind: 'unusable', why: 'networkMode' } as const]) {
            expect(op(new LifecycleModel('sealed'), { op: 'start', cfg, methods: null }).expectThrow, JSON.stringify(cfg)).toBe('TypeError');
        }
        for (const execTimeout of ['NaN', -1, 'Infinity', 150] as const) {
            expect(op(new LifecycleModel('sealed'), { op: 'start', cfg: sealed({ execTimeout }), methods: null }).expectThrow, String(execTimeout)).toBeNull();
        }
    });
    it('execute() is no member of the default build: a TypeError, and nothing runs', () => {
        const model = sealedStanding();
        const frame = op(model, { op: 'execute', code: 'busy' });
        expect([frame.expectThrow, frame.executed?.accepted]).toEqual(['TypeError', false]);
        expect(model.env?.execBusy).toBe(false);
    });
    it('workerExecutionTimeout ends nothing: its termination is a divergence', () => {
        const model = sealedStanding(sealed({ execTimeout: 150 }));
        model.event(seen(model, 'ready', null));
        op(model, { op: 'call', method: 'act', spec: { k: 'busy', ms: 900 } });
        expect(() => model.event(seen(model, 'terminated', { reason: EXECUTION_TIMEOUT_REASON }))).toThrow(/unexpected terminated/);
    });
    it('a fetch record is a divergence: sealed mode has no network', () => {
        const model = sealedStanding();
        model.event(seen(model, 'ready', null));
        expect(() => model.event(seen(model, 'fetch', { url: `https://host.example/x?env=${model.env!.id}`, outcome: 'ok' }))).toThrow(/no network/);
    });
    it("an entry that calls import() builds, is never ready, and ends with its worker's finding while loading", () => {
        const model = sealedStanding(sealed({ entry: 'import.js' }));
        expect(model.pendingTermination).toBeNull();
        expect(() => model.event(seen(model, 'ready', null))).toThrow(/calls import\(\)/);
        const again = sealedStanding(sealed({ entry: 'import.js' }));
        again.event(seen(again, 'terminated', { reason: ENTRY_IMPORT_REASON }));
        expect(again.state).toBe('terminated');
        expect(again.coverage.has('event:terminated-entry-import|sealed')).toBe(true);
    });
    it('a build that started before the check of its file answered is not ready before the answer', () => {
        const model = new LifecycleModel('sealed');
        model.servedFile = { finding: null };
        op(model, { op: 'start', cfg: sealed(), methods: 'echo' });
        op(model, { op: 'insert' });
        expect(() => model.event(seen(model, 'ready', null))).toThrow(/before the check/);
    });
});
