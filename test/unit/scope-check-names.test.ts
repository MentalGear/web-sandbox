import { describe, it, expect, afterEach } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertEntryScoped, STRICT_DIRECTIVE } from '@src/lib/in-sandbox-view';
import { workerSource } from '@src/lib/view-passes';
import { beforeScopeCheck, STRINGIFIED } from '@src/lib/realms';
import { freeNames } from './free-names';
import { startWith } from './start-app';

/**
 * The scope-check scan (class G, captured intrinsics with their source scan; src/lib/realms.ts, BEFORE_SCOPE_CHECK).
 * The strict worker's prelude and entry are one script, so an entry that escapes its own scope has its top-level
 * functions bound to global names, `String` and `Error` among them, before the prelude's first statement runs. What runs
 * until the scope check has passed, the check's own refusal included, therefore names no free identifier but its
 * parameters, and reads no property of them: any name it looked up could call the entry's code.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The scope check's statement, as the prelude's statements start (host.ts, _preludeStatements). */
const SCOPE_CHECK = `${STRICT_DIRECTIVE}(${assertEntryScoped.toString()})(g);`;

afterEach(() => {
    document.body.replaceChildren();
});

describe('what runs before the scope check has passed names no global (BD9:CHL-1)', () => {
    it('the registry lists the scope check, and the rows it lists name no free identifier but their parameters, and read no property of them', async () => {
        const names = beforeScopeCheck();
        expect(names).toEqual(['assertEntryScoped']);
        for (const name of names) {
            const module = await import(path.join(ROOT, STRINGIFIED[name].module));
            expect(freeNames(module[name].toString()), name).toEqual([]);
        }
    });

    it("sealed mode's worker source: up to the end of the scope check's statement, the prelude's function, its call and the check, nothing else runs, and none of it names a global", async () => {
        const { defineWebSandbox } = await import('@src/host');
        defineWebSandbox({ documentUrl: '/sealed-document.html' });
        const el = document.createElement('web-sandbox') as any;
        document.body.appendChild(el);
        startWith(el, { entry: 'main.js' }, { files: { 'main.js': 'void 0', 'a.css': 'p {}' } });
        const init = el._strictInit;
        const prelude: string = init.workerPrelude;
        const head = '(function (g, files, entrySource) {';
        expect(prelude.startsWith(head + SCOPE_CHECK)).toBe(true);
        const source = workerSource(prelude, init.appFiles, init.entry, init.entryDone).source;
        // the call: the global object and the files' and the entry's literals, evaluated before the prelude's body
        const call = source.slice(prelude.length, source.indexOf(';\n(function () {\n'));
        expect(call.startsWith('(this, ')).toBe(true);
        expect(freeNames(`${head}${SCOPE_CHECK}})${call}`)).toEqual([]);
    });

    it('the scan finds what it looks for (positive control): the check as it named String and Error, a property of its parameter, a name bound only in another block, and every form it does not model', () => {
        const named = `function assertEntryScoped(g) {
            const O = {}.constructor;
            const names = O.getOwnPropertyNames(g);
            for (let i = 0; i < names.length; i++) {
                const descriptor = O.getOwnPropertyDescriptor(g, names[i]);
                if (descriptor && descriptor.configurable === false && typeof descriptor.value === "function") {
                    throw new Error('[Sandbox] the entry declares "' + String(names[i]).slice(0, 64) + '"');
                }
            }
        }`;
        expect(freeNames(named).map(line => line.split(': ')[1])).toEqual(['the free name Error', 'the free name String']);
        const sample = `function f(g, h) {
            const own = g.name;
            const list = h[0];
            { const inner = 1; }
            const outside = inner;
            const later = () => undefined;
            const { a } = g;
            const x = \`\${g}\`;
            try {} catch ({ message }) {}
            class C {}
            const ok = (v) => { return v.length + own + list + outside + later + x; };
            for (let i = 0; i < 2; i++) { ok(i); }
            return i;
        }`;
        // the forms it does not model first, then the names, each in the text's order
        expect(freeNames(sample).map(line => line.split(': ')[1])).toEqual([
            'an arrow whose body is an expression (not modelled)', 'a destructuring declaration (not modelled)', 'a template substitution (not modelled)',
            'a catch binding that is not a plain name (not modelled)', 'a class (not modelled)',
            'a property of the parameter g', 'a property of the parameter h', 'the free name inner', 'the free name undefined', 'the free name a',
            'the free name message', 'the free name C', 'the free name i',
        ]);
    });
});
