/**
 * Content auto-sizing, host side (backlog B6). Opt-in with `autoResize: true`, in sealed, strict and cooperative mode.
 *
 * The guest bootstrap (in-sandbox-script.ts; in sealed and strict mode, the view) observes the guest's root element with a
 * ResizeObserver and reports the content height over the port as a first-class RESIZE frame, outside the broker, so no
 * exposed method name can collide with it. The host turns reports into the element's height here.
 *
 * Every report is a claim of the guest's realm (in sealed and strict mode, the view's): guest code cannot post on the port itself
 * (CAPTURE_POINT, ADR-002#the-channel), but it can bend what the bootstrap measures, and a report may be any value, as
 * often as the realm likes, whenever it likes. So nothing here trusts a
 * report beyond its shape, nor its timing, and this module is the one place a report can become a height:
 *   - validation: a finite, non-negative number, rounded up to whole pixels and clamped to
 *     AUTO_RESIZE_MAX_HEIGHT; anything else is not a report and is dropped;
 *   - never lower (BD11:OPEN-1, BD10:EGRESS-1): within one environment the height written never decreases. A report no
 *     taller than the height written, or than the report already waiting, is not a change; the tallest report wins. The
 *     guest sees the pointer while it is over its box, pressed there, or from a `wheel` event the moment a scroll brings
 *     its box under a resting pointer, which WebKit tells the host page 110 to 214 ms later (BD11:OPEN-1). A shrink at
 *     that moment would move the host page's content after the element up under the pointer, and the user's click would
 *     land on a control of the host page's they did not aim at. No rule that asks where the pointer is can hold that,
 *     since the browser says so only through events it may deliver late; a height that never decreases cannot move
 *     that content up at all, whatever the guest knows of the pointer. So a pointer over the element stays over it in
 *     a layout where a taller element covers its former box. Content that gets shorter leaves empty space below it until
 *     the next environment (`reset()`, `start()`);
 *   - the first size: the environment's first report is written as it is, lower or higher than the element's height
 *     (which the last environment may have set), and wherever the pointer is. It is the content's height at the frame's
 *     first rendering update, before which the user has seen nothing in the box to aim at, and a new environment
 *     starts when the embedder calls `reset()` or `start()`, at the embedder's time, not the guest's;
 *   - coalescing: reports only record the tallest height; it is written at the next animation frame, so
 *     the host writes at most once per frame however many reports arrive;
 *   - rate cap: two writes are at least AUTO_RESIZE_MIN_INTERVAL_MS apart, so a guest that grows every frame (or that
 *     floods the port) costs the host page at most AUTO_RESIZE_MAX_UPDATES_PER_SECOND relayouts per second. A report is
 *     never lost to the cap: the tallest one is written once the interval has passed, so the element always ends at
 *     the guest's tallest reported height;
 *   - the pointer hold, for growth (BD10:EGRESS-1): a growth is not written while the user's pointer is over the element,
 *     nor until AUTO_RESIZE_POINTER_QUIET_MS after it left (PointerPresence, below). A growth moves the host page's
 *     content after the element down, where a pointer that just left may be heading, and in a layout where a taller
 *     element does not cover its former box (a multi-column or wrapping container) it can move the element itself.
 *     Held, a growth lands once the host page knows the pointer is elsewhere. What is left is a growth the host page
 *     does not hold because it heard of the pointer late (WebKit's wheel scroll, above), which matters only in such a
 *     layout, a growth a guest times just after the hold, from the leave it observes (BD12:EMBEDDER-5), and a blind one
 *     (docs/THREAT-MODEL.md, out of scope; docs/API.md says to confirm in a `<dialog>` opened with `showModal()`). A touch has no hover, and on
 *     Chromium and WebKit the host page sees no event of a touch on the view: in sealed and strict mode the view holds
 *     its reports itself while a press that began in it lasts, and for the same quiet period after (in-sandbox-view.ts,
 *     startAutoResize).
 * What the cap does not bound is the cost of receiving the messages themselves (backlog S6's open note).
 *
 * Host-side only, never stringified into the guest, so it may use module scope freely.
 */

/** The tallest height, in CSS pixels, a guest can give the element; larger reports are clamped to it. */
export const AUTO_RESIZE_MAX_HEIGHT = 100000;

/** At most this many height changes per second (and never more than one per animation frame). */
export const AUTO_RESIZE_MAX_UPDATES_PER_SECOND = 30;

const AUTO_RESIZE_MIN_INTERVAL_MS = 1000 / AUTO_RESIZE_MAX_UPDATES_PER_SECOND;

/**
 * How long, in ms, a growth stays held after the user's pointer left the element (in the view: a height report, after a
 * press that began there ended). Longer than a user takes to leave the element for a control next to it and click that
 * (the redirect probes clicked 250 ms after the pointer came to rest), so that click lands before a held growth does;
 * short enough that content which grew while the user was in the box follows within half a second of their leaving it.
 */
export const AUTO_RESIZE_POINTER_QUIET_MS = 500;

/**
 * The height one RESIZE frame reports, or null when the frame is not a report: `height` must be a
 * finite number >= 0. Fractions are rounded up (a frame one pixel short shows a scrollbar), and values
 * above AUTO_RESIZE_MAX_HEIGHT are clamped to it. Nothing else on the frame is read.
 */
export function toResizeHeight(frame: unknown): number | null {
    if (!frame || typeof frame !== 'object') return null;
    const height = (frame as Record<string, unknown>).height;
    if (typeof height !== 'number' || !Number.isFinite(height) || height < 0) return null;
    if (height === 0) return 0; // -0 too
    return Math.min(Math.ceil(height), AUTO_RESIZE_MAX_HEIGHT);
}

/** The clock and frame scheduling the resizer runs on; the browser's by default, a fake one in unit tests. */
export interface ResizeScheduler {
    now(): number;
    requestFrame(callback: () => void): number;
    cancelFrame(handle: number): void;
    setTimer(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
    clearTimer(handle: ReturnType<typeof setTimeout>): void;
}

const BROWSER_SCHEDULER: ResizeScheduler = {
    now: () => performance.now(),
    requestFrame: (callback) => requestAnimationFrame(() => callback()),
    cancelFrame: (handle) => cancelAnimationFrame(handle),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: (handle) => clearTimeout(handle),
};

/**
 * Where the user's pointer is, for the hold: what the host page's own pointer events on the element say, one per element
 * for its life, so a pointer already resting over it is known to every environment. Only the host page's events feed
 * it: guest code cannot raise an event in the host page's realm, and every engine raises them as the pointer crosses the
 * element's box, the view inside it included (Chromium, Firefox and WebKit: `pointerenter` and `pointerleave` on the
 * element; while a press that began in the view lasts, no `pointerleave` until it is released and the pointer moves on
 * the host page, so a press is held too).
 */
export interface PointerPresence {
    /** A pointer that hovers entered the element. */
    enter(pointerId: number): void;
    /** A pointer left the element: once none is over it, the quiet period starts and `onFree` runs. */
    leave(pointerId: number): void;
    /** Every pointer is taken as gone (the element left its document); the quiet period starts. */
    clear(): void;
    /** How long a change must still wait, in ms: Infinity while a pointer is over the element, then what is left of the quiet period. */
    holdFor(): number;
    /** Called when the last pointer left: the element's current resizer sets it, and clears it when it stops. */
    onFree: (() => void) | null;
}

/**
 * The pointer a host page's event on the element names, or null when the hold does not follow it: the event must be
 * trusted and carry a numeric `pointerId`, and a touch is left out (it has no hover; the view holds its presses).
 */
export function hoverPointerOf(event: Event): number | null {
    if (!event.isTrusted) return null;
    const { pointerId, pointerType } = event as Event & { pointerId?: unknown; pointerType?: unknown };
    if (typeof pointerId !== 'number' || pointerType === 'touch') return null;
    return pointerId;
}

export function createPointerPresence(scheduler: Pick<ResizeScheduler, 'now'> = BROWSER_SCHEDULER): PointerPresence {
    const over = new Set<number>(); // the pointers the element saw enter and not leave: one per device
    let quietUntil = -Infinity;
    const free = () => {
        quietUntil = scheduler.now() + AUTO_RESIZE_POINTER_QUIET_MS;
        presence.onFree?.();
    };
    const presence: PointerPresence = {
        enter: (pointerId) => {
            over.add(pointerId);
        },
        // a leave whose enter was not seen still starts the quiet period: the pointer was over the element
        leave: (pointerId) => {
            over.delete(pointerId);
            if (over.size === 0) free();
        },
        clear: () => {
            over.clear();
            free();
        },
        holdFor: () => (over.size > 0 ? Infinity : Math.max(0, quietUntil - scheduler.now())),
        onFree: null,
    };
    return presence;
}

export interface AutoResizer {
    /** Feed every inbound RESIZE frame here; it is validated (toResizeHeight) and coalesced. */
    report(frame: unknown): void;
    /** Writes from now on: the tallest report kept so far, then each later one that is taller. Idempotent. */
    open(): void;
    /** Stops for good: nothing scheduled runs, and later reports are ignored. Idempotent. */
    stop(): void;
}

/**
 * Starts a resizer for one frame generation, closed: it keeps the tallest report and writes nothing until `open()`,
 * so a report that arrives while the environment is still being built is not lost. `apply` receives each height to
 * write, already validated and clamped: first the environment's first report, then only heights taller than the last
 * one written, at most once per animation frame, at most AUTO_RESIZE_MAX_UPDATES_PER_SECOND times per second, and
 * never while `presence` holds it (but for the environment's first report).
 */
export function startAutoResize(apply: (height: number) => void, presence: PointerPresence, scheduler: ResizeScheduler = BROWSER_SCHEDULER): AutoResizer {
    let pending: number | null = null;     // the tallest valid report not yet written, taller than lastApplied
    let pendingIsFirst = false;            // `pending` is the environment's first report, which is not held
    let reported = false;                  // a valid report arrived
    let lastApplied: number | null = null; // the height last written
    let lastAppliedAt = -Infinity;
    let frame: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let opened = false;
    let stopped = false;

    const holdFor = () => (pendingIsFirst ? 0 : presence.holdFor());

    // Waits for the hold and the rate cap first (a timer, or the pointer's leave), then for a frame: a write always
    // happens inside a frame.
    const schedule = () => {
        if (!opened || stopped || pending === null || frame !== null || timer !== null) return;
        const wait = Math.max(lastAppliedAt + AUTO_RESIZE_MIN_INTERVAL_MS - scheduler.now(), holdFor());
        if (wait === Infinity) return; // presence.onFree schedules again
        if (wait > 0) {
            timer = scheduler.setTimer(() => {
                timer = null;
                schedule();
            }, wait);
            return;
        }
        frame = scheduler.requestFrame(onFrame);
    };

    const onFrame = () => {
        frame = null;
        if (stopped || pending === null) return;
        if (holdFor() > 0) {
            schedule(); // the pointer came over the element since the frame was asked for
            return;
        }
        const height = pending;
        pending = null;
        pendingIsFirst = false;
        lastApplied = height;
        lastAppliedAt = scheduler.now();
        apply(height);
    };

    // A report is a change only if it is taller than what is waiting, or, with nothing waiting, than what was written
    // (BD11:OPEN-1): so `pending` only rises, and every write is taller than the last.
    const isTaller = (height: number) => height > (pending ?? lastApplied ?? -Infinity);

    const report = (data: unknown) => {
        if (stopped) return;
        const height = toResizeHeight(data);
        if (height === null) return;
        const first = !reported; // the first size is written as it is, wherever the pointer is
        reported = true;
        if (!first && !isTaller(height)) return;
        pending = height; // the tallest report wins: one height is kept, however long the hold lasts
        pendingIsFirst = first;
        schedule();
    };
    presence.onFree = schedule;

    const open = () => {
        opened = true;
        schedule();
    };

    const stop = () => {
        stopped = true;
        pending = null;
        if (presence.onFree === schedule) presence.onFree = null;
        if (frame !== null) scheduler.cancelFrame(frame);
        if (timer !== null) scheduler.clearTimer(timer);
        frame = null;
        timer = null;
    };

    return { report, open, stop };
}
