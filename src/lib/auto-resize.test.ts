import { describe, it, expect } from 'vitest';
import { AUTO_RESIZE_MAX_HEIGHT, AUTO_RESIZE_MAX_UPDATES_PER_SECOND, AUTO_RESIZE_POINTER_QUIET_MS, createPointerPresence, hoverPointerOf, startAutoResize, toResizeHeight, type ResizeScheduler } from './auto-resize';

// A clock with frames every 16 ms and timers, advanced by hand.
function fakeScheduler() {
    let now = 0;
    let nextHandle = 1;
    const frames = new Map<number, () => void>();
    const timers = new Map<number, { at: number; callback: () => void }>();
    const scheduler: ResizeScheduler = {
        now: () => now,
        requestFrame: (callback) => { const handle = nextHandle++; frames.set(handle, callback); return handle; },
        cancelFrame: (handle) => { frames.delete(handle); },
        setTimer: (callback, ms) => { const handle = nextHandle++; timers.set(handle, { at: now + ms, callback }); return handle as any; },
        clearTimer: (handle) => { timers.delete(handle as any); },
    };
    // Runs the frame boundary at the current time: due timers first, then every frame callback requested so far.
    const frame = () => {
        for (const [handle, timer] of [...timers]) {
            if (timer.at > now) continue;
            timers.delete(handle);
            timer.callback();
        }
        const due = [...frames.values()];
        frames.clear();
        for (const callback of due) callback();
    };
    const advance = (ms: number, onFrame?: (index: number) => void) => {
        const end = now + ms;
        let index = 0;
        while (now + 16 <= end) {
            now += 16;
            onFrame?.(index++);
            frame();
        }
        now = end;
    };
    return { scheduler, frame, advance, pending: () => frames.size + timers.size };
}

describe('toResizeHeight (B6): only a finite, non-negative number is a report', () => {
    it('drops anything else, rounds fractions up and clamps to the maximum', () => {
        for (const height of [-1, -0.5, NaN, Infinity, -Infinity, '100', null, undefined, {}, [100], true, 10n]) {
            expect(toResizeHeight({ type: 'RESIZE', height }), String(height)).toBeNull();
        }
        for (const frame of [null, undefined, 'RESIZE', 42, {}]) expect(toResizeHeight(frame)).toBeNull();
        expect(toResizeHeight({ height: 0 })).toBe(0);
        expect(toResizeHeight({ height: -0 })).toBe(0);
        expect(toResizeHeight({ height: 12.01 })).toBe(13);
        expect(toResizeHeight({ height: AUTO_RESIZE_MAX_HEIGHT })).toBe(AUTO_RESIZE_MAX_HEIGHT);
        expect(toResizeHeight({ height: AUTO_RESIZE_MAX_HEIGHT + 0.5 })).toBe(AUTO_RESIZE_MAX_HEIGHT);
        expect(toResizeHeight({ height: Number.MAX_VALUE })).toBe(AUTO_RESIZE_MAX_HEIGHT);
    });

    it('pins the limits', () => {
        expect(AUTO_RESIZE_MAX_HEIGHT).toBe(100000);
        expect(AUTO_RESIZE_MAX_UPDATES_PER_SECOND).toBe(30);
    });
});

describe('startAutoResize (B6)', () => {
    it('writes only at a frame, once per frame, with the tallest report', () => {
        const clock = fakeScheduler();
        const applied: number[] = [];
        const resizer = startAutoResize(height => applied.push(height), createPointerPresence(clock.scheduler), clock.scheduler);
        resizer.open();

        resizer.report({ height: 100 });
        resizer.report({ height: 300 });
        resizer.report({ height: 200 });
        expect(applied).toEqual([]);
        clock.advance(16);
        expect(applied).toEqual([300]);
    });

    it('never writes the same height twice in a row, and ignores malformed reports', () => {
        const clock = fakeScheduler();
        const applied: number[] = [];
        const resizer = startAutoResize(height => applied.push(height), createPointerPresence(clock.scheduler), clock.scheduler);
        resizer.open();

        resizer.report({ height: 100 });
        clock.advance(100);
        resizer.report({ height: 100 });
        resizer.report({ height: NaN });
        resizer.report({ height: -5 });
        clock.advance(100);
        expect(applied).toEqual([100]);
    });

    it('a report lower than the height written is not a change, the pointer anywhere (BD11:OPEN-1, BD10:EGRESS-1)', () => {
        const clock = fakeScheduler();
        const applied: number[] = [];
        const resizer = startAutoResize(height => applied.push(height), createPointerPresence(clock.scheduler), clock.scheduler);
        resizer.open();

        resizer.report({ height: 400 });
        clock.advance(100);
        // no pointer the host page knows of: what a guest sees when a wheel scroll brings the element under a resting pointer
        for (const height of [399, 100, 0, 30]) {
            resizer.report({ height });
            clock.advance(100);
        }
        expect(applied).toEqual([400]);
        expect(clock.pending(), 'nothing is scheduled for a lower report').toBe(0);
        resizer.report({ height: 401 }); // positive control: a growth is written
        clock.advance(16);
        expect(applied).toEqual([400, 401]);
    });

    it('a report lower than one still pending keeps the pending one; a taller one replaces it', () => {
        const clock = fakeScheduler();
        const applied: number[] = [];
        const resizer = startAutoResize(height => applied.push(height), createPointerPresence(clock.scheduler), clock.scheduler);
        resizer.open();

        resizer.report({ height: 100 });
        clock.advance(16);
        resizer.report({ height: 500 }); // waits for the rate cap
        resizer.report({ height: 200 });
        clock.advance(100);
        expect(applied).toEqual([100, 500]);
        resizer.report({ height: 600 });
        resizer.report({ height: 700 });
        resizer.report({ height: 650 });
        clock.advance(100);
        expect(applied).toEqual([100, 500, 700]);
    });

    it('a growing guest reporting every frame for ten seconds costs at most 30 writes per second, and its tallest report is written', () => {
        const clock = fakeScheduler();
        const applied: { height: number; at: number }[] = [];
        const resizer = startAutoResize(height => applied.push({ height, at: clock.scheduler.now() }), createPointerPresence(clock.scheduler), clock.scheduler);
        resizer.open();

        // a new, taller height before every frame, and a burst of 50 in some frames
        clock.advance(10000, index => {
            const bursts = index % 7 === 0 ? 50 : 1;
            for (let i = 0; i < bursts; i++) resizer.report({ height: 100 + index * 100 + i });
        });
        resizer.report({ height: 99999 });
        clock.advance(1000);

        expect(applied.length).toBeGreaterThan(100); // it did keep up, within the cap
        expect(applied.length).toBeLessThanOrEqual(10 * AUTO_RESIZE_MAX_UPDATES_PER_SECOND + 1);
        for (let i = 1; i < applied.length; i++) {
            expect(applied[i]!.at - applied[i - 1]!.at).toBeGreaterThanOrEqual(1000 / AUTO_RESIZE_MAX_UPDATES_PER_SECOND);
        }
        expect(applied.at(-1)!.height).toBe(99999);
    });

    it('a guest whose height oscillates every frame costs one write per new maximum', () => {
        const clock = fakeScheduler();
        const applied: number[] = [];
        const resizer = startAutoResize(height => applied.push(height), createPointerPresence(clock.scheduler), clock.scheduler);
        resizer.open();

        clock.advance(10000, index => resizer.report({ height: index % 2 ? 100 : 5000 }));
        expect(applied).toEqual([5000]);
    });

    it('stop() cancels what is scheduled and ignores later reports', () => {
        const clock = fakeScheduler();
        const applied: number[] = [];
        const resizer = startAutoResize(height => applied.push(height), createPointerPresence(clock.scheduler), clock.scheduler);
        resizer.open();

        resizer.report({ height: 100 });
        clock.advance(16);
        resizer.report({ height: 200 }); // waits for the rate cap: a timer
        expect(clock.pending()).toBe(1);
        resizer.stop();
        expect(clock.pending()).toBe(0);
        resizer.report({ height: 300 });
        resizer.stop();
        clock.advance(1000);
        expect(applied).toEqual([100]);
    });

    it('closed until open(): it keeps the tallest report the build sent before `ready`, and writes it at the next frame after', () => {
        const clock = fakeScheduler();
        const applied: number[] = [];
        const resizer = startAutoResize(height => applied.push(height), createPointerPresence(clock.scheduler), clock.scheduler);

        resizer.report({ height: 120 });
        resizer.report({ height: 420 });
        resizer.report({ height: 160 });
        clock.advance(1000);
        expect(applied).toEqual([]);
        expect(clock.pending()).toBe(0);
        resizer.open();
        clock.advance(16);
        expect(applied).toEqual([420]);
    });

    it("a new environment's resizer starts from its own first report, lower or higher than the last one's height (reset(), start())", () => {
        const clock = fakeScheduler();
        const presence = createPointerPresence(clock.scheduler);
        let elementHeight = 0;
        const run = (reports: number[]) => {
            const resizer = startAutoResize(height => { elementHeight = height; }, presence, clock.scheduler);
            resizer.open();
            for (const height of reports) {
                resizer.report({ height });
                clock.advance(100);
            }
            resizer.stop(); // the teardown
        };
        run([200, 700, 300]);
        expect(elementHeight).toBe(700);
        presence.enter(1); // the pointer rests over the element as the embedder resets it: the first size is not held
        run([216, 100]);
        expect(elementHeight, 'shorter than the last environment').toBe(216);
        run([900, 50]);
        expect(elementHeight, 'taller than the last environment').toBe(900);
    });
});

// A small seeded generator (mulberry32), so a failing sequence is the same on every run.
function seeded(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// The height never decreases within one resizer's life, whatever the guest reports and when (BD11:OPEN-1): over generated
// sequences of reports (some malformed), frames, pointer enters and leaves, open() and stop().
describe('startAutoResize: the written height is monotone under every order of reports', () => {
    const MOUSE = 1;
    const SEQUENCES = 400;

    type Outcome = { written: { height: number; at: number; holdFor: number }[]; reported: number[]; firstReport: number | null; stopped: boolean };

    function runSequence(seed: number, withPointer: boolean): Outcome {
        const random = seeded(seed);
        const clock = fakeScheduler();
        const presence = createPointerPresence(clock.scheduler);
        const written: Outcome['written'] = [];
        const reported: number[] = []; // the valid reports the resizer took, in order
        let firstReport: number | null = null;
        let stopped = false;
        const resizer = startAutoResize(height => written.push({ height, at: clock.scheduler.now(), holdFor: presence.holdFor() }), presence, clock.scheduler);
        if (random() < 0.5) resizer.open(); // else open() comes later in the sequence, as `ready` does
        const steps = 20 + Math.floor(random() * 80);
        for (let step = 0; step < steps; step++) {
            const pick = random();
            if (pick < 0.45) {
                const raw = random() < 0.1 ? NaN : Math.floor(random() * 2000) + (random() < 0.3 ? 0.5 : 0);
                resizer.report({ height: raw });
                const valid = toResizeHeight({ height: raw });
                if (!stopped && valid !== null) {
                    if (firstReport === null) firstReport = valid;
                    reported.push(valid);
                }
            } else if (pick < 0.75) {
                clock.advance(Math.floor(random() * 120));
            } else if (pick < 0.85) {
                if (withPointer) presence.enter(MOUSE);
            } else if (pick < 0.95) {
                if (withPointer) presence.leave(MOUSE);
            } else if (pick < 0.98) {
                resizer.open();
            } else if (step > steps / 2) {
                resizer.stop();
                stopped = true;
            }
        }
        // the end: the pointer gone, the environment ready, time for the hold and the cap to pass
        if (withPointer) presence.leave(MOUSE);
        resizer.open();
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS + 1000);
        return { written, reported, firstReport, stopped };
    }

    function maximumOf(heights: number[]): number {
        let maximum = -Infinity;
        for (const height of heights) maximum = Math.max(maximum, height);
        return maximum;
    }

    for (const withPointer of [false, true]) {
        it(`${SEQUENCES} generated sequences ${withPointer ? 'with' : 'without'} a pointer over the element: each write is taller than the last, inside the cap and the hold, and the last is the tallest report`, () => {
            for (let seed = 1; seed <= SEQUENCES; seed++) {
                const { written, reported, firstReport, stopped } = runSequence(seed, withPointer);
                const label = `seed ${seed}`;
                for (let i = 1; i < written.length; i++) {
                    expect(written[i]!.height, `${label}: write ${i}`).toBeGreaterThan(written[i - 1]!.height);
                    expect(written[i]!.at - written[i - 1]!.at, `${label}: write ${i}`).toBeGreaterThanOrEqual(1000 / AUTO_RESIZE_MAX_UPDATES_PER_SECOND);
                }
                for (let i = 0; i < written.length; i++) {
                    const write = written[i]!;
                    expect(reported, `${label}: write ${i} is a reported height`).toContain(write.height);
                    // only the environment's first report is written with the pointer over the element
                    if (i > 0 || write.height !== firstReport) expect(write.holdFor, `${label}: write ${i} while held`).toBe(0);
                }
                if (stopped || reported.length === 0) continue;
                expect(written.at(-1)?.height, `${label}: the last write`).toBe(maximumOf(reported));
            }
        });
    }
});

// The pointer hold, for growth: the guest sees the pointer only while it is over the element, and a growth it reports
// then can still move the host page's content where the pointer is heading, or the element itself in a layout where a
// taller element does not cover its former box.
describe('startAutoResize: the pointer hold', () => {
    const MOUSE = 1;
    const PEN = 2;

    // A resizer whose first report (the first size, never held) has been written, so the next one is held like any other.
    function started() {
        const clock = fakeScheduler();
        const presence = createPointerPresence(clock.scheduler);
        const applied: { height: number; at: number }[] = [];
        const resizer = startAutoResize(height => applied.push({ height, at: clock.scheduler.now() }), presence, clock.scheduler);
        resizer.open();
        resizer.report({ height: 100 });
        clock.advance(100);
        const heights = () => {
            const list: number[] = [];
            for (const write of applied) list.push(write.height);
            return list;
        };
        return { clock, presence, applied, resizer, heights };
    }

    it('a growth while the pointer is over the element waits until the quiet period after its leave, and the tallest wins', () => {
        const { clock, presence, applied, resizer, heights } = started();
        presence.enter(MOUSE);
        resizer.report({ height: 400 });
        clock.advance(5000);
        resizer.report({ height: 900 });
        resizer.report({ height: 50 });
        clock.advance(5000);
        expect(heights()).toEqual([100]);

        presence.leave(MOUSE);
        const leftAt = clock.scheduler.now();
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS - 20);
        expect(heights(), 'written inside the quiet period').toEqual([100]);
        clock.advance(100);
        expect(heights()).toEqual([100, 900]);
        expect(applied[1]!.at - leftAt).toBeGreaterThanOrEqual(AUTO_RESIZE_POINTER_QUIET_MS);
    });

    it('a growth while no pointer is over the element is written at the next frame (positive control)', () => {
        const { clock, resizer, heights } = started();
        resizer.report({ height: 400 });
        clock.advance(16);
        expect(heights()).toEqual([100, 400]);
    });

    it("the environment's first report is written at once, the pointer over the element or not; a later growth is held, a lower report never written", () => {
        const clock = fakeScheduler();
        const presence = createPointerPresence(clock.scheduler);
        const applied: number[] = [];
        presence.enter(MOUSE); // resting over the element before the environment started
        const resizer = startAutoResize(height => applied.push(height), presence, clock.scheduler);
        resizer.open();
        resizer.report({ height: 300 });
        clock.advance(16);
        expect(applied).toEqual([300]);
        resizer.report({ height: 40 });
        resizer.report({ height: 500 });
        clock.advance(2000);
        expect(applied).toEqual([300]);
        presence.leave(MOUSE);
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS + 16);
        expect(applied).toEqual([300, 500]);
    });

    it('a first report followed by a lower one before its frame is still the first size; followed by a taller one, it is held as the taller one is', () => {
        const lower = fakeScheduler();
        const lowerPresence = createPointerPresence(lower.scheduler);
        const lowerApplied: number[] = [];
        lowerPresence.enter(MOUSE);
        const first = startAutoResize(height => lowerApplied.push(height), lowerPresence, lower.scheduler);
        first.open();
        first.report({ height: 300 });
        first.report({ height: 40 }); // not a change
        lower.advance(16);
        expect(lowerApplied).toEqual([300]);

        const taller = fakeScheduler();
        const tallerPresence = createPointerPresence(taller.scheduler);
        const tallerApplied: number[] = [];
        tallerPresence.enter(MOUSE);
        const second = startAutoResize(height => tallerApplied.push(height), tallerPresence, taller.scheduler);
        second.open();
        second.report({ height: 300 });
        second.report({ height: 600 });
        taller.advance(2000);
        expect(tallerApplied).toEqual([]);
        tallerPresence.leave(MOUSE);
        taller.advance(AUTO_RESIZE_POINTER_QUIET_MS + 16);
        expect(tallerApplied).toEqual([600]);
    });

    it('the pointer coming back within the quiet period holds the growth again', () => {
        const { clock, presence, resizer, heights } = started();
        presence.enter(MOUSE);
        resizer.report({ height: 400 });
        presence.leave(MOUSE);
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS / 2);
        presence.enter(MOUSE);
        clock.advance(5000);
        expect(heights()).toEqual([100]);
        presence.leave(MOUSE);
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS + 16);
        expect(heights()).toEqual([100, 400]);
    });

    it('a frame asked for before the pointer came over writes nothing', () => {
        const { clock, presence, resizer, heights } = started();
        resizer.report({ height: 400 }); // a frame is asked for now
        presence.enter(MOUSE);          // the pointer comes over before it runs
        clock.advance(1000);
        expect(heights()).toEqual([100]);
        presence.leave(MOUSE);
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS + 16);
        expect(heights()).toEqual([100, 400]);
    });

    it('two pointers over the element: held until both have left', () => {
        const { clock, presence, resizer, heights } = started();
        presence.enter(MOUSE);
        presence.enter(PEN);
        resizer.report({ height: 400 });
        presence.leave(MOUSE);
        clock.advance(2000);
        expect(heights()).toEqual([100]);
        presence.leave(PEN);
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS + 16);
        expect(heights()).toEqual([100, 400]);
    });

    it('a leave whose enter was not seen, and clear(), start the quiet period too', () => {
        for (const end of ['leave', 'clear'] as const) {
            const { clock, presence, resizer, heights } = started();
            resizer.report({ height: 400 });
            if (end === 'leave') presence.leave(MOUSE);
            else presence.clear();
            clock.advance(AUTO_RESIZE_POINTER_QUIET_MS - 20);
            expect(heights(), end).toEqual([100]);
            clock.advance(100);
            expect(heights(), end).toEqual([100, 400]);
        }
    });

    it('a flood of reports while held keeps one height and schedules nothing; the tallest is written', () => {
        const { clock, presence, resizer, heights } = started();
        presence.enter(MOUSE);
        clock.advance(10000, index => {
            for (let i = 0; i < 50; i++) resizer.report({ height: 1000 + ((index * 50 + i) % 977) });
        });
        expect(clock.pending(), 'timers or frames waiting while the pointer is over').toBe(0);
        resizer.report({ height: 777 });
        presence.leave(MOUSE);
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS + 16);
        expect(heights()).toEqual([100, 1976]);
    });

    it('a stopped resizer is no longer woken by a leave', () => {
        const { clock, presence, resizer, heights } = started();
        presence.enter(MOUSE);
        resizer.report({ height: 400 });
        resizer.stop();
        expect(presence.onFree).toBeNull();
        presence.leave(MOUSE);
        clock.advance(1000);
        expect(clock.pending()).toBe(0);
        expect(heights()).toEqual([100]);
    });
});

describe('hoverPointerOf: the host page events the hold follows', () => {
    const event = (fields: Record<string, unknown>) => fields as unknown as Event;

    it('a trusted mouse or pen event names its pointer; an untrusted one, a touch or one without a numeric pointerId does not', () => {
        expect(hoverPointerOf(event({ isTrusted: true, pointerId: 1, pointerType: 'mouse' }))).toBe(1);
        expect(hoverPointerOf(event({ isTrusted: true, pointerId: 7, pointerType: 'pen' }))).toBe(7);
        expect(hoverPointerOf(event({ isTrusted: false, pointerId: 1, pointerType: 'mouse' }))).toBeNull();
        expect(hoverPointerOf(event({ isTrusted: true, pointerId: 3, pointerType: 'touch' }))).toBeNull();
        expect(hoverPointerOf(event({ isTrusted: true, pointerId: '1', pointerType: 'mouse' }))).toBeNull();
        expect(hoverPointerOf(event({ isTrusted: true }))).toBeNull();
    });
});
