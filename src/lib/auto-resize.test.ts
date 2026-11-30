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
    it('writes only at a frame, once per frame, with the newest report', () => {
        const clock = fakeScheduler();
        const applied: number[] = [];
        const resizer = startAutoResize(height => applied.push(height), createPointerPresence(clock.scheduler), clock.scheduler);
        resizer.open();

        resizer.report({ height: 100 });
        resizer.report({ height: 200 });
        resizer.report({ height: 300 });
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

    it('a report every frame for ten seconds costs at most 30 writes per second, and the last report is written', () => {
        const clock = fakeScheduler();
        const applied: { height: number; at: number }[] = [];
        const resizer = startAutoResize(height => applied.push({ height, at: clock.scheduler.now() }), createPointerPresence(clock.scheduler), clock.scheduler);
        resizer.open();

        // an oscillating guest: a different height before every frame, and a burst of 50 in some frames
        clock.advance(10000, index => {
            const bursts = index % 7 === 0 ? 50 : 1;
            for (let i = 0; i < bursts; i++) resizer.report({ height: index % 2 ? 100 + i : 5000 + i });
        });
        resizer.report({ height: 777 });
        clock.advance(1000);

        expect(applied.length).toBeGreaterThan(100); // it did keep up, within the cap
        expect(applied.length).toBeLessThanOrEqual(10 * AUTO_RESIZE_MAX_UPDATES_PER_SECOND + 1);
        for (let i = 1; i < applied.length; i++) {
            expect(applied[i]!.at - applied[i - 1]!.at).toBeGreaterThanOrEqual(1000 / AUTO_RESIZE_MAX_UPDATES_PER_SECOND);
        }
        expect(applied.at(-1)!.height).toBe(777);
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

    it('closed until open(): it keeps the newest report the build sent before `ready`, and writes it at the next frame after', () => {
        const clock = fakeScheduler();
        const applied: number[] = [];
        const resizer = startAutoResize(height => applied.push(height), createPointerPresence(clock.scheduler), clock.scheduler);

        resizer.report({ height: 120 });
        resizer.report({ height: 420 });
        clock.advance(1000);
        expect(applied).toEqual([]);
        expect(clock.pending()).toBe(0);
        resizer.open();
        clock.advance(16);
        expect(applied).toEqual([420]);
    });
});

// The pointer hold: the guest sees the pointer only while it is over the element, so a change it reports then must not
// move the host page's content under it (a layout-shift click redirect).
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
        return { clock, presence, applied, resizer, heights: () => applied.map(write => write.height) };
    }

    it('a change while the pointer is over the element waits until the quiet period after its leave, and the newest wins', () => {
        const { clock, presence, applied, resizer, heights } = started();
        presence.enter(MOUSE);
        resizer.report({ height: 400 });
        clock.advance(5000);
        resizer.report({ height: 50 });
        clock.advance(5000);
        expect(heights()).toEqual([100]);

        presence.leave(MOUSE);
        const leftAt = clock.scheduler.now();
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS - 20);
        expect(heights(), 'written inside the quiet period').toEqual([100]);
        clock.advance(100);
        expect(heights()).toEqual([100, 50]);
        expect(applied[1]!.at - leftAt).toBeGreaterThanOrEqual(AUTO_RESIZE_POINTER_QUIET_MS);
    });

    it('a change while no pointer is over the element is written at the next frame (positive control)', () => {
        const { clock, resizer, heights } = started();
        resizer.report({ height: 400 });
        clock.advance(16);
        expect(heights()).toEqual([100, 400]);
    });

    it("the environment's first report is written at once, the pointer over the element or not; the next is held", () => {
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
        clock.advance(2000);
        expect(applied).toEqual([300]);
    });

    it('a first report superseded before its frame is held as the newer one is', () => {
        const clock = fakeScheduler();
        const presence = createPointerPresence(clock.scheduler);
        const applied: number[] = [];
        presence.enter(MOUSE);
        const resizer = startAutoResize(height => applied.push(height), presence, clock.scheduler);
        resizer.open();
        resizer.report({ height: 300 });
        resizer.report({ height: 40 });
        clock.advance(2000);
        expect(applied).toEqual([]);
        presence.leave(MOUSE);
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS + 16);
        expect(applied).toEqual([40]);
    });

    it('the pointer coming back within the quiet period holds the change again', () => {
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

    it('a flood of reports while held keeps one height and schedules nothing; the last one is written', () => {
        const { clock, presence, resizer, heights } = started();
        presence.enter(MOUSE);
        clock.advance(10000, index => {
            for (let i = 0; i < 50; i++) resizer.report({ height: 1000 + index * 50 + i });
        });
        expect(clock.pending(), 'timers or frames waiting while the pointer is over').toBe(0);
        resizer.report({ height: 777 });
        presence.leave(MOUSE);
        clock.advance(AUTO_RESIZE_POINTER_QUIET_MS + 16);
        expect(heights()).toEqual([100, 777]);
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
