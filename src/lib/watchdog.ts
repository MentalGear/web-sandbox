/**
 * Liveness watchdog for one frame generation (backlog S6, cooperative and worker mode; ADR-003).
 *
 * The host pings the guest over the private port and the guest's bootstrap answers each ping from its
 * port handler (see in-sandbox-script.ts). A guest whose event loop is blocked — an endless loop, or
 * synchronous work longer than the budget — cannot answer, and once nothing has been heard for the
 * whole budget the watchdog calls `onExpire`, exactly once. The host then terminates the sandbox.
 *
 * What it can bound: a blocked guest event loop, wherever the guest runs on a different thread or
 * process from the host — worker mode on every browser, and cooperative mode where the browser puts the
 * sandboxed frame in its own process (browser policy: Chromium often does, not in every environment). What it cannot: where the frame shares
 * the host's thread, a guest loop blocks these timers too, so nothing here runs until the guest yields.
 * That is a platform limit; strict mode (ADR-005) avoids it by running guest code only in a worker, which
 * this watchdog watches there on every browser. It is a liveness check, not a
 * security boundary: a guest that answers pings is merely alive, and the host keeps explicit control
 * through terminate().
 *
 * Host-side only, never stringified into the guest, so it may use module scope freely.
 *
 * Timing. The budget is split into TICKS_PER_BUDGET ticks. Each tick checks whether an answer arrived
 * since the previous tick, then sends the next ping. Expiry needs TICKS_PER_BUDGET silent ticks in a
 * row, so a peer that answers at least once per budget is never stopped, and a peer that falls silent
 * is stopped between one and 1.25 budgets after its last answer.
 * Counting ticks rather than comparing timestamps is deliberate: time in which the HOST itself was
 * stalled (a long task on the host page, a throttled background tab) produces no ticks, so it is never
 * counted against the guest. After a host stall exactly one tick runs, possibly before the answer that
 * is already queued gets delivered; that costs one silent tick, never a termination. Ticks are chained
 * timeouts rather than an interval, so two ticks can never run back to back.
 */

import { setLongTimeout, type LongTimeout } from './long-timer';

export interface WatchdogOptions {
    /** How long the peer may stay silent, in ms. Must be a finite number > 0 (see watchdogBudget); any size (long-timer.ts). */
    timeoutMs: number;
    /** Posts `{ type: 'PING', n }` to the peer. */
    ping: (n: number) => void;
    /** Called once, when the peer stayed silent for the whole budget. The watchdog is stopped by then. */
    onExpire: () => void;
}

export interface Watchdog {
    /** Feed the `n` of every inbound PONG here. Anything but an answer to a ping still unanswered is ignored. */
    handlePong(n: unknown): void;
    /** Stops pinging for good. Idempotent; after it neither `ping` nor `onExpire` is ever called again. */
    stop(): void;
}

const TICKS_PER_BUDGET = 4;

/**
 * The smallest `watchdogTimeout` the config takes besides `0` (off), in ms (S70): a smaller one ends a healthy guest,
 * which start() refuses to configure (config-schema.ts). A tick is a chained timer the browser clamps to about 4 ms
 * once nested, and every answer crosses a thread, so a budget of a few ms runs out on the round trip alone; under load
 * the guest's thread waits for a core as well. With Chromium 159, Firefox 159 and WebKit 27.2 on a 4-core machine at a
 * load average of 10 to 19, an idle guest and one busy with 4 ms tasks, renders and log lines, in every mode, were ended
 * at budgets up to 50 ms (Firefox, the busy guest) and never at 100 ms or more, in windows of 4 and 20 s; the lifecycle
 * model's runs saw a starved strict worker miss a 250 ms budget at a load average of 15 to 19 (WebKit;
 * test/model/generator.ts). The minimum is 20 times the first and 4 times the second.
 */
export const WATCHDOG_MIN_TIMEOUT_MS = 1000;

/** The budget a config value asks for, or 0 (watchdog off) for anything that is not a finite number > 0. */
export function watchdogBudget(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
    return value;
}

/** Sends the first ping now and keeps pinging until stop() or expiry. */
export function startWatchdog({ timeoutMs, ping, onExpire }: WatchdogOptions): Watchdog {
    const interval = timeoutMs / TICKS_PER_BUDGET;
    let lastSent = 0;       // n of the newest ping sent
    let lastAnswered = 0;   // n of the newest ping answered
    let heard = false;      // an answer arrived since the previous tick
    let silentTicks = 0;
    let timer: LongTimeout | null = null;
    let stopped = false;

    const stop = () => {
        stopped = true;
        timer?.cancel();
        timer = null;
    };

    // The next tick is armed before posting, so a transport that throws cannot stop the watchdog: the
    // peer simply goes unheard and the budget runs out.
    const sendPing = () => {
        timer = setLongTimeout(tick, interval);
        lastSent++;
        ping(lastSent);
    };

    const tick = () => {
        timer = null;
        if (stopped) return;
        silentTicks = heard ? 0 : silentTicks + 1;
        heard = false;
        if (silentTicks >= TICKS_PER_BUDGET) {
            stop();
            onExpire();
            return;
        }
        sendPing();
    };

    // An answer counts only if it answers a ping we sent and is newer than the last one counted: a
    // repeated, stale or made-up n proves nothing about the guest's loop running now.
    const handlePong = (n: unknown) => {
        if (stopped) return;
        if (typeof n !== 'number' || !Number.isInteger(n)) return;
        if (n <= lastAnswered || n > lastSent) return;
        lastAnswered = n;
        heard = true;
    };

    sendPing();
    return { handlePong, stop };
}
