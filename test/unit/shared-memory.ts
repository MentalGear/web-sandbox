/**
 * The `SharedArrayBuffer` constructor, for a unit test that makes shared memory: the unit environment's global has no such
 * name, as a page that is not cross-origin isolated has none (test/unit/jsdom-environment.ts), and a shared
 * `WebAssembly.Memory`'s buffer is one there as on every engine.
 */
export const SharedMemory: SharedArrayBufferConstructor = Object.getPrototypeOf(new WebAssembly.Memory({ initial: 0, maximum: 1, shared: true }).buffer).constructor;
