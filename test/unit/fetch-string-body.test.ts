import '@src/network'; // the network build: sandboxFetch() and `fetchBridge` are its (ADR-009)
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inSandboxScript } from '@src/lib/in-sandbox-script';
import { createBroker, RPC_MAX_BYTES } from '@src/lib/rpc';
import { createSizeOf } from '@src/lib/structured-size';
import { createFetchBridge, MAX_MAX_BYTES, toFetchPolicy } from '@src/lib/fetch-bridge';
import { DEFAULT_CALL_BUDGET } from '@src/lib/config-schema';

/**
 * A `sandboxFetch()` request body given as a string counts two bytes a character (structured-size.ts), with the
 * rest of its call, against the most one call carries (RPC_MAX_BYTES). So a string body is carried up to RPC_MAX_BYTES / 2
 * characters less half of what the rest of the call measures, and a longer one is refused ARGS_NOT_TRANSFERABLE by the
 * guest's broker before it reaches the bridge, whatever `fetchBridge.maxBytes` allows (S70: the owner chose to document
 * it). Here the bootstrap's own sandboxFetch() sends the longest such body to the host's broker and the bridge, and is
 * refused one character more; the option's documentation states the same numbers, taken from the constants.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

class FakeEvent {
    stopImmediatePropagation() {}
}
class FakeMessageEvent extends FakeEvent {
    readonly isTrusted = true;
    constructor(private readonly init: { data?: unknown; ports?: unknown[] }) { super(); }
    get data() { return this.init.data; }
    get ports() { return this.init.ports ?? []; }
}
// A port whose postMessage hands the frame on as a browser's does: a structured clone.
class ClonePort {
    frames: any[] = [];
    private handler: ((event: unknown) => void) | null = null;
    postMessage(frame: unknown) { this.frames.push(structuredClone(frame)); }
    get onmessage() { return this.handler; }
    set onmessage(handler) { this.handler = handler; }
    deliver(data: unknown) { this.handler!(new FakeMessageEvent({ data })); }
}
class FakeMessageChannel {
    readonly port1 = new ClonePort();
    readonly port2 = new ClonePort();
}
const PLATFORM = { MessagePort: ClonePort, MessageEvent: FakeMessageEvent, Event: FakeEvent, MessageChannel: FakeMessageChannel };
const originals: Record<string, unknown> = {};
const originalAddEventListener = globalThis.addEventListener;

beforeEach(() => {
    for (const [name, value] of Object.entries(PLATFORM)) {
        originals[name] = (globalThis as any)[name];
        (globalThis as any)[name] = value;
    }
    (globalThis as any).addEventListener = () => {};
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
});

afterEach(() => {
    globalThis.addEventListener = originalAddEventListener;
    for (const name of Object.keys(PLATFORM)) (globalThis as any)[name] = originals[name];
    delete (globalThis as any).bridge;
    delete (globalThis as any).sandboxFiles;
    delete (globalThis as any).sandboxFetch;
    vi.restoreAllMocks();
});

const SILENT_CONSOLE = new Proxy({}, { get: () => () => {} }) as Console;
const URL_ = 'https://api.example/upload';

/** Strict mode's bootstrap with the fetch bridge on and the default call budget, attached to a cloning port. */
function guestWithBridge() {
    const features = { externalPort: true, fetchBridge: { timeoutMs: 10000 }, callBudget: { ...DEFAULT_CALL_BUDGET } };
    const comms = inSandboxScript(false, 'strict', SILENT_CONSOLE, createBroker, features, createSizeOf);
    const port = new ClonePort();
    comms.attach(port as any);
    port.frames.length = 0;
    return { port, sandboxFetch: (globalThis as any).sandboxFetch as (input: string, init: object) => Promise<Response> };
}

/** The host's side: its broker, with the bridge at the largest `maxBytes` behind `sandbox:fetch`, and what reached the transport. */
function hostWithBridge() {
    const bodies: string[] = [];
    const bridge = createFetchBridge({
        policy: toFetchPolicy({ allow: [new URL(URL_).origin], maxBytes: MAX_MAX_BYTES, methods: ['POST'] }, () => {})!,
        hostOrigin: 'https://host.example',
        onRecord: () => {},
        transport: async (_request, init) => {
            bodies.push(init.body as string);
            return new Response('stored');
        },
    });
    const broker = createBroker(() => {}, { sizeOf: createSizeOf() });
    broker.exposeReserved('sandbox:fetch', (request: unknown) => bridge.handle(request));
    return { broker, bodies };
}

/** What the call carrying `body` measures besides the body's own characters: its frame as the guest's broker builds it. */
function restOfCall(): number {
    const frame = { type: 'RPC_REQ', id: 1, method: 'sandbox:fetch', args: [{ url: URL_, method: 'POST', headers: [], body: '' }] };
    return createSizeOf()(frame, Infinity);
}

describe('a string request body of sandboxFetch() is carried up to RPC_MAX_BYTES / 2 characters less half of the rest of its call', () => {
    it('the longest one reaches the bridge whole; one character more is refused ARGS_NOT_TRANSFERABLE by the guest, and nothing is sent', async () => {
        const longest = Math.floor((RPC_MAX_BYTES - restOfCall()) / 2);
        // the edge is inside what `maxBytes` allows, so only the call's cap decides it
        expect(longest).toBeLessThan(MAX_MAX_BYTES);
        const { port, sandboxFetch } = guestWithBridge();
        const host = hostWithBridge();

        const refused = await sandboxFetch(URL_, { method: 'POST', body: 'x'.repeat(longest + 1) }).then(() => null, (error: any) => error?.code);
        expect(refused).toBe('ARGS_NOT_TRANSFERABLE');
        expect(port.frames).toEqual([]);

        void sandboxFetch(URL_, { method: 'POST', body: 'x'.repeat(longest) });
        const sent = port.frames.filter(frame => frame.type === 'RPC_REQ' && frame.method === 'sandbox:fetch');
        expect(sent.map(frame => frame.args[0].body.length)).toEqual([longest]);
        host.broker.handleMessage(sent[0]);
        await vi.waitFor(() => expect(host.bodies.map(body => body.length)).toEqual([longest]));
    });

    it("the rest of the call is its URL and header names and values at two bytes a character, and a few hundred bytes besides; the option's documentation states the bound from the constants", () => {
        expect(restOfCall() - 2 * URL_.length).toBeLessThan(512);
        // the edge binds only where `maxBytes` may be set past it
        expect(MAX_MAX_BYTES).toBeGreaterThan(RPC_MAX_BYTES / 2);
        const source = readFileSync(path.join(ROOT, 'src/lib/fetch-bridge.ts'), 'utf8');
        const maxBytesDoc = source.slice(source.indexOf('export interface FetchBridgeConfig'), source.indexOf('maxBytes?: number;'));
        const doc = maxBytesDoc.slice(maxBytesDoc.lastIndexOf('/**'));
        expect(doc).toContain(`\`${RPC_MAX_BYTES}\``);
        expect(doc).toContain(`\`${RPC_MAX_BYTES / 2}\``);
        expect(doc).toContain('ARGS_NOT_TRANSFERABLE');
        // docs/API.md's sentence on the request body that fits one call (Configuration) states the same bound
        const api = readFileSync(path.join(ROOT, 'docs/API.md'), 'utf8').replace(/\s+/g, ' ');
        const sentence = api.slice(api.indexOf('a `fetchBridge` request body'), api.indexOf('and a guest write of the whole file quota'));
        expect(sentence).toContain(`one longer than \`${RPC_MAX_BYTES / 2}\` characters, half of \`RPC_MAX_BYTES\``);
    });
});
