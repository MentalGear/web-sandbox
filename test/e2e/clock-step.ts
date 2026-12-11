/**
 * The resolution of a realm's `performance.now()`, read inside that realm (test/e2e/worker-isolation.spec.ts reads the
 * guest's, with a header and without it): the smallest non-zero difference between two consecutive readings in 300 ms of
 * reading the clock, in ms, to the nanosecond (the steps are multiples of the engine's resolution, whose sums a double
 * does not hold exactly). It counts no tick, gap or busy share of the host page's, which test/e2e/host-share.ts measures
 * (backlog T9): test/unit/host-share.test.ts lets this file alone read consecutive clock values.
 */
export const CLOCK_STEP = `let min = Infinity;
let last = performance.now();
const end = last + 300;
for (;;) {
    const now = performance.now();
    if (now > end) break;
    if (now > last && now - last < min) min = now - last;
    last = now;
}
return Math.round(min * 1e6) / 1e6;`;
