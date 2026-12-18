import { test, expect, buildOfMode } from './fixture';
import { CONSOLE_RELAY } from '@src/lib/in-sandbox-script';

/**
 * BD15:REALM-1: in a worker (sealed, strict and worker mode) the guest's `console` is the bootstrap's object, holding the
 * relayed names of CONSOLE_RELAY and nothing else, in place of the browser's. A member of the browser's console the list
 * does not name (Chromium's `context()` and `createTask()`, Firefox's `exception()`, WebKit's `screenshot()`, `clear()`
 * everywhere) is not there to call, so nothing a guest calls writes to the browser's console past the relay's budget
 * (through `console.context().log` every line would reach it). The relayed names still relay, each at its level. The unit test of
 * the construction is src/lib/in-sandbox-script.test.ts ("the guest's console").
 */

const RELAYED = CONSOLE_RELAY.map(([name]) => name);
// Members of the browser's console the list does not name, on at least one engine of the suite
const UNLISTED = ['clear', 'context', 'createTask', 'exception', 'screenshot', 'takeHeapSnapshot', 'record', 'recordEnd'];
const MARK = 'REALM1-MARK';

for (const mode of ['sealed', 'strict', 'worker'] as const) {
    test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });

        test("the guest's console holds the relayed names only, is tagged as a console, and no other is on the global's chain", async ({ sandbox }) => {
            await sandbox.open();
            const program = sandbox.guest();
            const seen = program.value(`
                const absent = {};
                for (const name of ${JSON.stringify(UNLISTED)}) absent[name] = typeof console[name];
                const chain = [];
                for (let p = self; p; p = Object.getPrototypeOf(p)) chain.push(Object.prototype.hasOwnProperty.call(p, 'console'));
                const ours = console;
                delete self.console;
                const afterDelete = typeof self.console;
                self.console = ours;
                return { keys: Reflect.ownKeys(ours).map(String).sort(), absent, tag: Object.prototype.toString.call(ours), chain, afterDelete };
            `);
            expect(await program.mount({ mode })).toBe('ready');
            const { keys, absent, tag, chain, afterDelete } = await seen();
            expect(keys).toEqual([...RELAYED, 'Symbol(Symbol.toStringTag)'].sort());
            expect(absent).toEqual(Object.fromEntries(UNLISTED.map(name => [name, 'undefined'])));
            expect(tag).toBe('[object console]');
            expect(chain.filter(Boolean)).toHaveLength(1); // the global's own, and no copy of the browser's behind it
            expect(chain[0]).toBe(true);
            expect(afterDelete).toBe('undefined');
        });

        test('a flood through every member the list does not name writes nothing to the browser\'s console, and the relayed lines are held to the budget', async ({ sandbox, page }) => {
            const browserLines: string[] = [];
            page.on('console', message => { if (message.text().includes(MARK)) browserLines.push(message.type()); });
            await sandbox.open();
            const program = sandbox.guest();
            const flood = program.later(`
                for (let i = 0; i < 2000; i++) {
                    for (const name of ${JSON.stringify(UNLISTED)}) {
                        try {
                            if (name === 'context') console.context('${MARK}').log('${MARK} ' + i);
                            else console[name]('${MARK} ' + i);
                        } catch {}
                    }
                    console.log('${MARK} relayed ' + i);
                }
            `);
            expect(await program.mount({ mode })).toBe('ready');
            await flood();
            await expect.poll(async () => (await sandbox.logs()).some(line => /lines past that are dropped/.test(line)), { timeout: 10000 }).toBe(true);
            await page.waitForTimeout(1500); // what the browser's console would show arrives by then
            const relayed = (await sandbox.logs()).filter(line => line.startsWith(`${MARK} relayed `));
            // the relay's budget dropped some: at most LOG_EVENTS_PER_SECOND in any second, and the flood may span two
            expect(relayed.length).toBeGreaterThan(0);
            expect(relayed.length).toBeLessThan(2000);
            expect(browserLines).toEqual([]);
            expect(await sandbox.state()).toBe('ready');
        });

        test('each relayed name still relays, at its level; the ones with no level relay nothing', async ({ sandbox, page }) => {
            await sandbox.open();
            const program = sandbox.guest();
            const call = program.later(`
                for (const name of ${JSON.stringify(RELAYED)}) {
                    if (name === 'assert') console.assert(false, 'relay-' + name);
                    else console[name]('relay-' + name);
                }
            `);
            expect(await program.mount({ mode })).toBe('ready');
            await page.evaluate(() => {
                (window as any).levelsHeard = [];
                document.querySelector('web-sandbox')!.addEventListener('sandbox-log', (event) => {
                    const detail = (event as CustomEvent).detail;
                    const text = detail.args.map(String).join(' ');
                    if (text.includes('relay-')) (window as any).levelsHeard.push([text.slice(text.indexOf('relay-') + 'relay-'.length), detail.level]);
                });
            });
            await call();
            const expected = CONSOLE_RELAY.filter(([, level]) => level !== null).map(([name, level]) => [name, level]);
            await expect.poll(() => page.evaluate(() => (window as any).levelsHeard), { timeout: 10000 }).toEqual(expected);
        });
    });
}
