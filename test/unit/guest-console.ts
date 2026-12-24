/**
 * The guest's console in a unit test of a worker's bootstrap. In worker, strict and sealed mode the bootstrap puts an
 * object of its own, holding the relayed methods only, in place of the global's `console` (BD15:REALM-1), so a test that
 * runs one logs through `guestConsole()` and gives the unit environment its own console back with `restoreConsole()`.
 */
const environmentConsole = Object.getOwnPropertyDescriptor(globalThis, 'console')!;

/** The global's `console` now: after a worker's bootstrap ran, the guest's. */
export const guestConsole = (): Console => (globalThis as { console: Console }).console;

/** Puts the unit environment's own `console` back in place. */
export const restoreConsole = (): void => {
    Object.defineProperty(globalThis, 'console', environmentConsole);
};
