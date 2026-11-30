import { test, expect, ORIGIN, buildOfMode, type SandboxDriver } from './fixture';
import { covering } from './realistic-host';
import { VIEW_MODES, type ViewMode } from './view-modes';

/**
 * The scope check's domain (BD10:OPEN-1; class G, the captured intrinsics with their source scan, at the scope check of
 * src/lib/in-sandbox-view.ts, assertEntryScoped). The worker's source is one classic script, so an entry that closes its
 * own function early declares at the top level of that script, and its declarations are bound before the prelude's first
 * statement. The check refuses every own property of the global object that is a writable data property and not
 * configurable. These tests enumerate the domain in the browser, at run time, on every engine:
 *   - what the platform has: a fresh dedicated worker's own non-configurable properties are all read-only, so the check
 *     refuses none of them (and every sandbox that starts is the check passing on the worker as the view builds it);
 *   - what a declaration leaves: a `var`, a function declaration and an Annex B function in a block, of every name of the
 *     worker global's prototype chain and of a sample of its own names, change the global object only by such a property;
 *   - what the sandbox does with each: an entry that escapes its scope and declares any of those names never starts, in
 *     strict and in sealed mode, and its refusal names the declaration.
 * A top-level let, const or class makes no property of the global object: the prelude's reads of `g.<name>` stay the
 * platform's, and a bare read of a name it shadows throws in its temporal dead zone (test/e2e/strict-entry-scope-and-links.spec.ts, C2).
 */

/** An own property of the global object: its name, its kind, whether it is writable and whether it is configurable. */
type OwnProperty = [name: string, kind: 'data' | 'accessor', writable: boolean, configurable: boolean];
/** What a worker reports of its global object: its own properties, and every name of its prototype chain. */
type GlobalShape = { own: Map<string, OwnProperty>; chain: string[] };

// Run at the top of the script with `this`, through intrinsics reached by syntax: the declarations it is joined with may
// have replaced any global name (`function Object() {}`), the reporter's postMessage excepted (it is never declared below).
// A list of entries, not an object keyed by name: `__proto__` is a name a declaration can take.
const REPORTER = `(function (g) {
    var O = ({}).constructor, own = [], chain = [], names = O.getOwnPropertyNames(g);
    for (var i = 0; i < names.length; i++) {
        var d = O.getOwnPropertyDescriptor(g, names[i]);
        own.push([names[i], O.prototype.hasOwnProperty.call(d, 'value') ? 'data' : 'accessor', d.writable === true, d.configurable === true]);
    }
    for (var p = O.getPrototypeOf(g); p; p = O.getPrototypeOf(p)) {
        var at = O.getOwnPropertyNames(p);
        for (var j = 0; j < at.length; j++) if (chain.indexOf(at[j]) < 0) chain.push(at[j]);
    }
    g.postMessage({ own: own, chain: chain });
})(this);`;

/** The shape of a dedicated worker's global object whose script is `declarations` and then the reporter. */
async function shapeOf(sandbox: SandboxDriver, declarations: string): Promise<GlobalShape> {
    const reported = await sandbox.page.evaluate((source) => new Promise<{ own: OwnProperty[]; chain: string[] }>((resolve, reject) => {
        const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
        worker.onmessage = (event) => { resolve(event.data); worker.terminate(); };
        worker.onerror = (event) => reject(new Error('the worker failed: ' + event.message));
    }), `${declarations}\n${REPORTER}`);
    const own = new Map<string, OwnProperty>();
    for (const property of reported.own) own.set(property[0], property);
    return { own, chain: reported.chain };
}

/** The names of `shape` that are of the kind the scope check refuses: an own data property, writable and not configurable. */
const refusedKind = (shape: GlobalShape): string[] => {
    const names: string[] = [];
    for (const [name, kind, writable, configurable] of shape.own.values()) {
        if (kind === 'data' && writable && !configurable) names.push(name);
    }
    return names;
};
/** The names of the chain that are no own property of the global object. */
const chainOnly = (shape: GlobalShape): string[] => shape.chain.filter(name => !shape.own.has(name));

// Own names of the worker's global object that the prelude reads, deletes or keeps (a sample: every engine has them).
const OWN_SAMPLE = ['Object', 'Reflect', 'Function', 'String', 'Error', 'Worker', 'WorkerNavigator', 'EventTarget', 'Crypto', 'IDBFactory', 'onmessage', 'close'];
// The reporter's channel, which the declarations below leave alone; the sandbox's tests declare it too.
const REPORTER_NEEDS = ['postMessage'];

test.describe('a top-level declaration of the worker script changes the global object only by an own, writable, non-configurable data property', () => {
    test("a fresh dedicated worker's global object has no such property: its own non-configurable properties are read-only", async ({ sandbox }) => {
        const fresh = await shapeOf(sandbox, '');
        expect(refusedKind(fresh)).toEqual([]);
        const nonConfigurable: OwnProperty[] = [];
        for (const property of fresh.own.values()) if (!property[3]) nonConfigurable.push(property);
        expect(nonConfigurable.sort()).toEqual([['Infinity', 'data', false, false], ['NaN', 'data', false, false], ['undefined', 'data', false, false]]);
        expect(fresh.chain).toEqual(expect.arrayContaining(['navigator', 'setTimeout', 'setInterval', 'indexedDB', 'addEventListener', 'toString', '__proto__']));
    });

    test('a var of every name of the prototype chain and of every own name: each name of the chain becomes such a property, and no own property changes', async ({ sandbox }) => {
        const fresh = await shapeOf(sandbox, '');
        const own = [...fresh.own.keys()];
        const declared = await shapeOf(sandbox, [...own, ...chainOnly(fresh)].map(name => `var ${name};`).join('\n'));
        expect(refusedKind(declared).sort()).toEqual(chainOnly(fresh).sort());
        for (const name of own) expect(declared.own.get(name), name).toEqual(fresh.own.get(name));
        expect(declared.own.size).toBe(fresh.own.size + chainOnly(fresh).length);
    });

    test('a function declaration, top-level or in a block (Annex B), of every name of the chain and of own names: each becomes such a property', async ({ sandbox }) => {
        const fresh = await shapeOf(sandbox, '');
        const chain = chainOnly(fresh).filter(name => !REPORTER_NEEDS.includes(name) && !OWN_SAMPLE.includes(name));
        const half = Math.ceil(chain.length / 2);
        const declared = await shapeOf(sandbox, [
            ...[...OWN_SAMPLE, ...chain.slice(0, half)].map(name => `function ${name}() {}`),
            ...chain.slice(half).map(name => `{ function ${name}() {} }`),
        ].join('\n'));
        expect(refusedKind(declared).sort()).toEqual([...OWN_SAMPLE, ...chain].sort());
    });
});

/**
 * An entry that closes its own function, makes `declaration` at the top level of the worker script, and opens a function
 * again; were it to run, it would log the line `ran`.
 */
const escaping = (declaration: string, ran: string) => `}).call(this);\n${declaration}\n(function () {\nconsole.log(${JSON.stringify(ran)});`;
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Mounts an entry that escapes its scope with `declaration` in `mode`, and says what went wrong: null where it never
 * started (terminated before `ready`, its code never run) and its refusal names `name`.
 */
async function refusal(sandbox: SandboxDriver, mode: ViewMode, declaration: string, name: string): Promise<string | null> {
    const ran = `ENTRY RAN: ${declaration}`;
    await sandbox.forgetFiles();
    await sandbox.clearLogs();
    expect(await sandbox.registerFiles({ 'main.js': escaping(declaration, ran) })).toBe('ok');
    const state = await sandbox.mount({ mode, entry: 'main.js' });
    if (state !== 'terminated') return `${name}: ${state}`;
    const named = await sandbox.waitForLog(new RegExp(`^Uncaught .*the entry declares "${literal(name)}" at the top level`), 3000).then(() => true, () => false);
    const logs = await sandbox.logs();
    if (logs.includes(ran)) return `${name}: the entry ran`;
    if (!logs.includes('[Sandbox] the guest entry failed to start')) return `${name}: not "the guest entry failed to start" (${JSON.stringify(logs)})`;
    return named ? null : `${name}: the refusal does not name it (${JSON.stringify(logs)})`;
}

/** The worker global's prototype chain, enumerated in the browser: a fresh worker's, the one the view's is made as. */
async function chainNames(sandbox: SandboxDriver): Promise<string[]> {
    return chainOnly(await shapeOf(sandbox, ''));
}

for (const mode of VIEW_MODES) test.describe(`${mode} mode: an entry that escapes its scope and declares any name of the worker global never starts`, () => {
    test.use({ build: buildOfMode(mode) });
    test.describe.configure({ mode: 'parallel' });

    test('a var of every name of the prototype chain', async ({ sandbox }) => {
        test.setTimeout(120_000);
        const problems: string[] = [];
        for (const name of await chainNames(sandbox)) {
            const problem = await refusal(sandbox, mode, `var ${name};`, name);
            if (problem) problems.push(problem);
        }
        expect(problems).toEqual([]);
    });

    test('a function declaration of every name of the prototype chain and of own names, and an Annex B function of some', async ({ sandbox }) => {
        test.setTimeout(120_000);
        const problems: string[] = [];
        for (const name of new Set([...await chainNames(sandbox), ...OWN_SAMPLE, ...REPORTER_NEEDS])) {
            const problem = await refusal(sandbox, mode, `function ${name}() {}`, name);
            if (problem) problems.push(problem);
        }
        for (const name of ['navigator', 'setTimeout', 'indexedDB']) {
            const problem = await refusal(sandbox, mode, `{ function ${name}() {} }`, name);
            if (problem) problems.push(`{ function ${problem} }`);
        }
        expect(problems).toEqual([]);
    });
});

// The proof of the finding (BD10:OPEN-1), sealed mode at its default configuration: `var navigator` hid the platform's
// navigator from the globals allowlist, so WorkerNavigator.prototype kept `permissions`, and WebKit answered the guest's
// query with the host origin's grants.
test.describe('sealed mode at its default configuration, with grants to the host origin', () => {
    test("an entry that escapes its scope with `var navigator` never starts, and the guest reads no grant; without the escape the worker's navigator has no permission API", async ({ sandbox, page, context }) => {
        await context.grantPermissions(['geolocation', 'notifications'], { origin: ORIGIN });
        const own = await page.evaluate(() => navigator.permissions.query({ name: 'notifications' as PermissionName }).then(status => status.state));
        expect(own, "positive control: the host page reads its origin's grant").toBe('granted');
        // what the guest reads: the platform's navigator, through the getter on the scope's prototype the var hides
        const reader = `
            let platform = null;
            for (let p = Object.getPrototypeOf(self); p && !platform; p = Object.getPrototypeOf(p)) {
                const d = Object.getOwnPropertyDescriptor(p, 'navigator');
                if (d && d.get) platform = d.get.call(self);
            }
            const permissions = platform && platform.permissions;
            (permissions ? permissions.query({ name: 'notifications' }).then(s => s.state, e => 'refused') : Promise.resolve('no permission API'))
                .then(state => console.log('GRANT ' + state));`;
        await sandbox.registerFiles({ 'main.js': `}).call(this);\nvar navigator;\n(function () {\nconsole.log('ENTRY RAN');${reader}` });
        expect(await page.evaluate(() => startFresh({ entry: 'main.js' }))).toBe('terminated');
        expect(await sandbox.waitForLog('the guest entry failed to start')).toBe('[Sandbox] the guest entry failed to start');
        expect(await sandbox.waitForLog(/^Uncaught .*the entry declares "navigator" at the top level/)).toBeTruthy();
        await page.waitForTimeout(500); // a query the entry made would have answered by now
        expect((await sandbox.logs()).filter(line => line.startsWith('ENTRY RAN') || line.startsWith('GRANT')), covering('permissionState', 'the escaped entry never ran, so it read no grant')).toEqual([]);
        // the control: the same reader in an entry that keeps its scope finds no permission API on the platform's navigator
        await sandbox.forgetFiles();
        await sandbox.clearLogs();
        await sandbox.registerFiles({ 'main.js': reader });
        expect(await page.evaluate(() => startFresh({ entry: 'main.js' }))).toBe('ready');
        expect(await sandbox.waitForLog(/^GRANT /), covering('permissionState', "the platform's navigator, read past any own property, has no permissions member")).toBe('GRANT no permission API');
    });
});
